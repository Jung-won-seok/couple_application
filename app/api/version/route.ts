export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(
    { version: process.env.SAITNAL_COMPILED_BUILD },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}
