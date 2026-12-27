import ArtifactClient from "./ArtifactClient";

export default async function ArtifactPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ArtifactClient id={id} />;
}
