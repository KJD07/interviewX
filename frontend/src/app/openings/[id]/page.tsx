import type { Metadata } from "next";
import { openingMetadata, OpeningPage } from "./shared";

type Params = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  return openingMetadata((await params).id);
}

// "/openings/42": redirects to "/openings/42/<title>-at-<organization>".
export default async function Page({ params }: Params) {
  const { id } = await params;
  return <OpeningPage idParam={id} requestedPath={`/openings/${id}`} />;
}
