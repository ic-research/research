import { BookOpen } from "lucide-react";

export default function HomePage() {
  return (
    <main className="flex h-full items-center justify-center p-8">
      <div className="max-w-sm text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-accent">
          <BookOpen className="h-6 w-6 text-muted-foreground" />
        </div>
        <h1 className="mb-2 text-xl font-semibold text-foreground">Welcome to Efficio Research</h1>
        <p className="text-sm text-muted-foreground">
          Select a document from the sidebar, or upload a new paper to get started.
        </p>
      </div>
    </main>
  );
}
