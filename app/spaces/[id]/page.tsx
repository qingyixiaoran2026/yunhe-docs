import Home from "../../page";

export default async function SharedSpacePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <Home spaceId={id} />;
}
