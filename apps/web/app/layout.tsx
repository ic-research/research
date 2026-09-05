import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Efficio Research",
  description: "Read, chat, and take notes on research papers with AI assistance.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-white text-gray-900 antialiased">{children}</body>
    </html>
  );
}
