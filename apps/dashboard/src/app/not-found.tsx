import React from "react";
import Link from "next/link";
import { Block, BlockColours } from "@/components/art/Block";

export const metadata = { title: "Page not found · Sentinel" };

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4 py-12">
      <BlockColours />
      <Block height={60} className="mb-7 w-20" />
      <h1 className="title">This page doesn't exist</h1>
      <p className="mt-1.5 text-muted">The address may be mistyped, or the page was removed.</p>
      <p className="mt-8 flex flex-wrap gap-3">
        <Link href="/overview" className="btn btn-primary">Open dashboard</Link>
        <Link href="/" className="btn">Home page</Link>
      </p>
    </main>
  );
}
