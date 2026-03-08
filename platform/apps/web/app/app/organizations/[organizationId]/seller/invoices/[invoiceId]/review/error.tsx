"use client";
export default function ReviewError({reset}:{reset:()=>void}){return <section className="panel" role="alert"><h1>Submission review unavailable</h1><p>No submission was created. Reload the current invoice snapshot before trying again.</p><button className="button" onClick={reset} type="button">Reload review</button></section>}
