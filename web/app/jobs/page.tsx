import FeedPage from "../components/FeedPage";

export default function Page({ searchParams }: PageProps<"/jobs">) {
  return (
    <FeedPage title="Jobs" feed="job" path="/jobs" searchParams={searchParams} />
  );
}