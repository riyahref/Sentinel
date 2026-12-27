"use client";

import React from "react";
import { ErrorNotice } from "@/components/ui/Notice";

/** A mistake in a screen. The navigation stays, and so does the session. */
export default function ScreenError({ reset }: { reset: () => void }) {
  return <ErrorNotice title="This screen stopped working." message="Try again. If it happens once more, reload the page." onRetry={reset} />;
}
