export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col justify-center gap-6 px-4 py-12 sm:px-8">
      <p
        className="inline-flex w-fit items-center gap-2 rounded-full border border-amber-400/40 bg-amber-400/10 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-amber-200"
        data-testid="simulated-label"
      >
        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-amber-300" />
        Simulated data
      </p>
      <div className="space-y-4">
        <h1 className="break-words text-4xl font-bold tracking-tight sm:text-6xl">StationChalu</h1>
        <p className="max-w-2xl text-base leading-relaxed text-slate-300 sm:text-lg">
          Takes a battery-swapping station from a fault report to a verified fix.
        </p>
      </div>
      <p className="max-w-xl text-sm leading-relaxed text-slate-400">
        Every reading, driver and event in this app is simulated. Fault probabilities are our own
        assumptions, not real station data or results.
      </p>
    </main>
  );
}
