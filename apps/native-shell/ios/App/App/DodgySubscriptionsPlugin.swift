import Capacitor
import Foundation
import StoreKit

@objc(DodgySubscriptionsPlugin)
public class DodgySubscriptionsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "DodgySubscriptionsPlugin"
    public let jsName = "DodgySubscriptions"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getProducts", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getTipProducts", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getUnfinishedTips", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "purchase", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "purchaseTip", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "currentEntitlements", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "restore", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "finish", returnType: CAPPluginReturnPromise)
    ]

    private var updatesTask: Task<Void, Never>?
    private var unfinishedTransactions: [UInt64: Transaction] = [:]
    // Keep these IDs aligned with apps/mobile/src/lib/native-apple-tips.ts.
    private let tipProductIds: Set<String> = [
        "nz.dodgydeals.support.small",
        "nz.dodgydeals.support.medium",
        "nz.dodgydeals.support.large"
    ]

    @objc override public func load() {
        updatesTask = Task { @MainActor [weak self] in
            for await result in Transaction.updates {
                guard let self else { return }
                guard case .verified(let transaction) = result else { continue }
                if self.tipProductIds.contains(transaction.productID) {
                    if transaction.revocationDate != nil {
                        await transaction.finish()
                        continue
                    }
                    self.unfinishedTransactions[transaction.id] = transaction
                    continue
                }
                self.unfinishedTransactions[transaction.id] = transaction
                let payload = self.transactionPayload(transaction, jwsRepresentation: result.jwsRepresentation)
                self.notifyListeners("transactionUpdated", data: ["transaction": payload])
            }
        }
    }

    deinit {
        updatesTask?.cancel()
    }

    @objc func getProducts(_ call: CAPPluginCall) {
        guard let productIds = call.getArray("productIds") as? [String], !productIds.isEmpty else {
            call.reject("At least one Apple product ID is required.", "INVALID_ARGUMENT")
            return
        }

        Task { @MainActor in
            do {
                let products = try await Product.products(for: Array(Set(productIds)))
                let response = products.map { product in
                    [
                        "id": product.id,
                        "displayName": product.displayName,
                        "description": product.description,
                        "displayPrice": product.displayPrice,
                        "currencyCode": product.priceFormatStyle.currencyCode,
                        "type": String(describing: product.type)
                    ]
                }
                call.resolve(["products": response])
            } catch {
                call.reject("Apple products could not be loaded.", "PRODUCTS_UNAVAILABLE", error)
            }
        }
    }

    @objc func getTipProducts(_ call: CAPPluginCall) {
        Task { @MainActor in
            do {
                let products = try await Product.products(for: Array(self.tipProductIds))
                let response = products.filter { $0.type == .consumable }.map { product in
                    [
                        "id": product.id,
                        "displayName": product.displayName,
                        "description": product.description,
                        "displayPrice": product.displayPrice,
                        "currencyCode": product.priceFormatStyle.currencyCode,
                        "type": "consumable"
                    ]
                }
                call.resolve(["products": response])
            } catch {
                call.reject("Apple support options could not be loaded.", "PRODUCTS_UNAVAILABLE", error)
            }
        }
    }

    @objc func getUnfinishedTips(_ call: CAPPluginCall) {
        Task { @MainActor in
            var transactions: [[String: String]] = []
            for await result in Transaction.unfinished {
                guard case .verified(let transaction) = result,
                      self.tipProductIds.contains(transaction.productID) else { continue }
                if transaction.revocationDate != nil {
                    await transaction.finish()
                    continue
                }
                self.unfinishedTransactions[transaction.id] = transaction
                transactions.append([
                    "productId": transaction.productID,
                    "transactionId": String(transaction.id),
                    "jwsRepresentation": result.jwsRepresentation
                ])
            }
            call.resolve(["transactions": transactions])
        }
    }

    @objc func purchase(_ call: CAPPluginCall) {
        guard let productId = call.getString("productId"), !productId.isEmpty,
              let accountToken = call.getString("appAccountToken"),
              let appAccountToken = UUID(uuidString: accountToken) else {
            call.reject("A product ID and valid account token are required.", "INVALID_ARGUMENT")
            return
        }

        Task { @MainActor in
            do {
                guard let product = try await Product.products(for: [productId]).first else {
                    call.reject("That Apple product is not available.", "PRODUCT_NOT_FOUND")
                    return
                }
                let result = try await product.purchase(options: [.appAccountToken(appAccountToken)])
                switch result {
                case .success(let verification):
                    guard case .verified(let transaction) = verification else {
                        call.reject("Apple could not verify this transaction.", "TRANSACTION_UNVERIFIED")
                        return
                    }
                    self.unfinishedTransactions[transaction.id] = transaction
                    call.resolve(self.transactionPayload(transaction, jwsRepresentation: verification.jwsRepresentation))
                case .userCancelled:
                    call.reject("The Apple purchase was cancelled.", "USER_CANCELLED")
                case .pending:
                    call.reject("The Apple purchase is pending approval.", "PENDING")
                @unknown default:
                    call.reject("Apple returned an unknown purchase state.", "UNKNOWN_PURCHASE_STATE")
                }
            } catch {
                call.reject("Apple could not complete the purchase.", "PURCHASE_FAILED", error)
            }
        }
    }

    @objc func purchaseTip(_ call: CAPPluginCall) {
        guard let productId = call.getString("productId"), tipProductIds.contains(productId) else {
            call.reject("That support option is not available.", "INVALID_ARGUMENT")
            return
        }
        let accountToken = call.getString("appAccountToken").flatMap(UUID.init(uuidString:))

        Task { @MainActor in
            do {
                guard let product = try await Product.products(for: [productId]).first,
                      product.type == .consumable else {
                    call.reject("That support option is not available.", "PRODUCT_NOT_FOUND")
                    return
                }
                let purchaseOptions: Set<Product.PurchaseOption> = accountToken.map {
                    [.appAccountToken($0)]
                } ?? []
                let result = try await product.purchase(options: purchaseOptions)
                switch result {
                case .success(let verification):
                    guard case .verified(let transaction) = verification,
                          transaction.productID == productId else {
                        call.reject("Apple could not verify this tip.", "TRANSACTION_UNVERIFIED")
                        return
                    }
                    // Keep the consumable unfinished until the server has
                    // recorded Apple's signed transaction. JavaScript calls
                    // finish only after that write succeeds.
                    self.unfinishedTransactions[transaction.id] = transaction
                    call.resolve([
                        "productId": productId,
                        "transactionId": String(transaction.id),
                        "jwsRepresentation": verification.jwsRepresentation
                    ])
                case .userCancelled:
                    call.reject("The Apple purchase was cancelled.", "USER_CANCELLED")
                case .pending:
                    call.reject("The Apple purchase is pending approval.", "PENDING")
                @unknown default:
                    call.reject("Apple returned an unknown purchase state.", "UNKNOWN_PURCHASE_STATE")
                }
            } catch {
                call.reject("Apple could not complete this tip.", "PURCHASE_FAILED", error)
            }
        }
    }

    @objc func currentEntitlements(_ call: CAPPluginCall) {
        Task { @MainActor in
            call.resolve(["transactions": await self.currentEntitlementPayloads()])
        }
    }

    @objc func restore(_ call: CAPPluginCall) {
        Task { @MainActor in
            do {
                try await AppStore.sync()
                call.resolve(["transactions": await self.currentEntitlementPayloads()])
            } catch {
                call.reject("Apple could not restore purchases.", "RESTORE_FAILED", error)
            }
        }
    }

    @objc func finish(_ call: CAPPluginCall) {
        guard let transactionIdString = call.getString("transactionId"),
              let transactionId = UInt64(transactionIdString),
              let productId = call.getString("productId"),
              !productId.isEmpty else {
            call.reject("A valid Apple transaction ID and product ID are required.", "INVALID_ARGUMENT")
            return
        }

        Task { @MainActor in
            // Use the latest transaction as a fast path, but only finish it
            // when its ID is the exact transaction requested by JavaScript.
            // A product can have newer renewals, so a product-level lookup
            // must never be treated as proof that an older transaction was
            // finished.
            if let unfinishedTransaction = self.unfinishedTransactions.removeValue(forKey: transactionId) {
                await unfinishedTransaction.finish()
                call.resolve(["finished": true])
                return
            }

            if let latestResult = await Transaction.latest(for: productId),
               case .verified(let latestTransaction) = latestResult,
               latestTransaction.id == transactionId {
                await latestTransaction.finish()
                call.resolve(["finished": true])
                return
            }

            // The requested transaction is not currently available to finish.
            // Return promptly so a stale StoreKit state cannot leave the
            // Capacitor purchase promise pending forever; Transaction.updates
            // will cache it if StoreKit delivers it later.
            call.resolve(["finished": false])
        }
    }

    private func currentEntitlementPayloads() async -> [[String: Any]] {
        var transactions: [[String: Any]] = []
        for await result in Transaction.currentEntitlements {
            guard case .verified(let transaction) = result else { continue }
            transactions.append(transactionPayload(transaction, jwsRepresentation: result.jwsRepresentation))
        }
        return transactions
    }

    private func transactionPayload(_ transaction: Transaction, jwsRepresentation: String) -> [String: Any] {
        let formatter = ISO8601DateFormatter()
        let environment: String
        if #available(iOS 16.0, *) {
            environment = String(describing: transaction.environment)
        } else {
            environment = "unknown"
        }
        return [
            "productId": transaction.productID,
            "transactionId": String(transaction.id),
            "originalTransactionId": String(transaction.originalID),
            "jwsRepresentation": jwsRepresentation,
            "environment": environment,
            "expiresDate": transaction.expirationDate.map { formatter.string(from: $0) } ?? NSNull(),
            "revocationDate": transaction.revocationDate.map { formatter.string(from: $0) } ?? NSNull()
        ]
    }
}
