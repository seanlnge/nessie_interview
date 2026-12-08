import FeedPage from "../components/FeedPage";

export default function Page({ searchParams }: PageProps<"/show">) {
  return (
    <FeedPage title="Show HN" feed="show" path="/show" searchParams={searchParams} />
  );
}