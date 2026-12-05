import { ContainerOutputStream } from './components/ContainerOutputStream';
import { DeploymentAndDaemonsColumn } from './components/DeploymentAndDaemonsColumn';
import { TelemetryAndRoomTray } from './components/TelemetryAndRoomTray';
import { TopTelemetryRibbon } from './components/TopTelemetryRibbon';
import { useVerdantContainer } from './hooks/useVerdantContainer';

export default function App() {
  const { snapshot, connection, lastFrameAt, errorMessage } = useVerdantContainer();

  if (!snapshot) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-[#07090E] px-6 text-center">
        <div className="flex items-center gap-2.5">
          <span className="inline-block h-2.5 w-2.5 bg-[#10B981] motion-safe:animate-pulse" />
          <h1 className="text-sm font-semibold tracking-tight text-[#F1F5F9]">
            Verdant Designer-Helper Runtime
          </h1>
        </div>
        <p className="mt-2 font-mono text-xs text-[#94A3B8]">
          {errorMessage
            ? `In-browser runtime notice: ${errorMessage}`
            : 'Initializing 100% client-side Verdant runtime in browser…'}
        </p>
      </main>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#07090E] text-[#F1F5F9]">
      <TopTelemetryRibbon
        snapshot={snapshot}
        connection={connection}
        lastFrameAt={lastFrameAt}
      />

      <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col lg:flex-row">
        <DeploymentAndDaemonsColumn snapshot={snapshot} />

        <div className="flex min-w-0 flex-1 flex-col">
          <ContainerOutputStream
            wakes={snapshot.wakes}
            logs={snapshot.logs}
            coalesceWindowMs={snapshot.automation.coalesceWindowMs}
          />
          <TelemetryAndRoomTray
            telemetry={snapshot.telemetry}
            threads={snapshot.threads}
            recentEvents={snapshot.recentEvents}
            peersTracked={snapshot.peersTracked}
          />
        </div>
      </main>
    </div>
  );
}
