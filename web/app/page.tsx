import FeedPage from "./components/FeedPage";

export default function Page({ searchParams }: PageProps<"/">) {
  return <FeedPage title="Top Stories" feed="top" path="/" searchParams={searchParams} />;
}
