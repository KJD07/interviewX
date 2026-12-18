import type { Metadata } from "next";
import { openingMetadata, OpeningPage } from "../shared";

type Params = { params: Promise<{ id: string; slug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  return openingMetadata((await params).id);
}

// "/openings/42/senior-backend-engineer-at-acme": only the id is looked up.
export default async function Page({ params }: Params) {
  const { id, slug } = await params;
  return <OpeningPage idParam={id} requestedPath={`/openings/${id}/${slug}`} />;
}
