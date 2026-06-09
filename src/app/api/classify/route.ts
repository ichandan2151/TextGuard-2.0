import { NextRequest, NextResponse } from "next/server";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const formData = await req.formData();
  const file = formData.get("file") as File | null;

  if (!file) {
    return NextResponse.json({ error: "No file uploaded." }, { status: 400 });
  }

  if (file.type !== "application/pdf") {
    return NextResponse.json({ error: "Only PDF files are supported." }, { status: 400 });
  }

  const bytes = await file.arrayBuffer();

  const modalUrl = process.env.MODAL_ENDPOINT_URL;
  if (!modalUrl) {
    return NextResponse.json({ error: "Server misconfiguration: missing MODAL_ENDPOINT_URL." }, { status: 500 });
  }

  const response = await fetch(modalUrl, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: bytes,
  });

  if (!response.ok) {
    const text = await response.text();
    return NextResponse.json({ error: `Model error: ${text}` }, { status: 500 });
  }

  const result = await response.json();
  return NextResponse.json(result);
}
