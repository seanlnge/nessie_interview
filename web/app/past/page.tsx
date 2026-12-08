import FeedPage from "../components/FeedPage";

export default function Page({ searchParams }: PageProps<"/past">) {
  return (
    <FeedPage title="Past: Best Stories" feed="best" path="/past" searchParams={searchParams} />
  );
}