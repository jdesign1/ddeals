export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function automatedModerationResponse() {
  return Response.json(
    { error: "Manual community moderation is disabled. Tips and reports are handled automatically." },
    { status: 410, headers: NO_STORE_HEADERS },
  );
}

export async function GET() {
  return automatedModerationResponse();
}

export async function POST() {
  return automatedModerationResponse();
}
