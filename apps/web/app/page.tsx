import Link from "next/link";

export default function HomePage() {
  return (
    <main className="mx-auto flex max-w-xl flex-col items-start gap-4 p-8">
      <h1 className="text-2xl font-semibold">Efficio Research</h1>
      <p className="text-gray-600">
        Read a paper, ask about a passage, and take your own notes alongside it.
      </p>
      <Link
        href="/library"
        className="rounded-md bg-gray-900 px-4 py-2 text-white hover:bg-gray-700"
      >
        Go to your library
      </Link>
    </main>
  );
}
