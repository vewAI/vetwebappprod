import { Suspense } from "react";
import CaseViewerClient from "./CaseViewerClient";

// Render dynamically per request so Next.js 16 never serves a static build-time
// RSC payload (`q: ""`) for `/case-viewer?id=...`, which otherwise writes the
// `?id=...` canonicalUrl into the client route cache under `/case-viewer` and
// bounces every subsequent `<Link href="/case-viewer">` back into that case.
export const dynamic = "force-dynamic";

export default async function CaseViewerPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string | string[] }>;
}) {
  await searchParams;
  return (
    <Suspense fallback={<div className="p-8 text-center">Loading case...</div>}>
      <CaseViewerClient />
    </Suspense>
  );
}
