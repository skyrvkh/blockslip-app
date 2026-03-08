"use client";

export default function EvidenceError({ reset }: { reset: () => void }) {
  return <section className="panel" role="alert"><h1>Evidence workspace unavailable</h1><p>Your invoice is unchanged. Try loading the workspace again.</p><button className="button" type="button" onClick={reset}>Try again</button></section>;
}
