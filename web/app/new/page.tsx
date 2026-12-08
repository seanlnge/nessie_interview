import FeedPage from "../components/FeedPage";

export default function Page({ searchParams }: PageProps<"/new">) {
  return (
    <FeedPage title="New Stories" feed="new" path="/new" searchParams={searchParams} />
  );
}