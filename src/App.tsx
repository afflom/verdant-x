import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ObservabilityDashboard } from './components/ObservabilityDashboard';
import { ProjectContextRail } from './components/ProjectContextRail';
import { TopObservabilityBar } from './components/TopObservabilityBar';
import { useVerdantContainer } from './hooks/useVerdantContainer';

interface ErrorBoundaryState {
  errorMessage: string | null;
}

class ObservabilityErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { errorMessage: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { errorMessage: error?.message || 'Unexpected display rendering error' };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error is surfaced cleanly in the boundary display
  }

  render() {
    if (this.state.errorMessage) {
      return (
        <div className="rounded-lg border border-[#EF4444]/40 bg-[#111827] p-5 font-mono text-xs text-[#EF4444]">
          Display render fault: {this.state.errorMessage}
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const {
    snapshot,
    provisionFromJoinToken,
    submitting,
    submitError,
    submitSuccess,
  } = useVerdantContainer();

  return (
    <div className="flex min-h-screen flex-col bg-[#0B0F17] text-[#F9FAFB]">
      <TopObservabilityBar snapshot={snapshot} />

      <div className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col lg:flex-row">
        <ProjectContextRail snapshot={snapshot} />

        <main className="min-w-0 flex-1 p-6">
          <ObservabilityErrorBoundary>
            <ObservabilityDashboard
              snapshot={snapshot}
              provisionFromJoinToken={provisionFromJoinToken}
              submitting={submitting}
              submitError={submitError}
              submitSuccess={submitSuccess}
            />
          </ObservabilityErrorBoundary>
        </main>
      </div>
    </div>
  );
}
