import FeedPage from "../components/FeedPage";

export default function Page({ searchParams }: PageProps<"/ask">) {
  return (
    <FeedPage title="Ask HN" feed="ask" path="/ask" searchParams={searchParams} />
  );
}