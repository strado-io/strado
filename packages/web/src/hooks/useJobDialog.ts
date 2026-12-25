import { useEffect, useState } from 'react';
import { useJobSteps, type JobProgress } from './jobSteps';

/** A confirm dialog whose action is a job: `confirm` starts it, `progress`
 * follows its steps, and `onDone` is called when it finishes. */
export function useJobDialog({ start, onDone, failed }: {
  start: () => Promise<{ jobId: string }>;
  onDone?: () => void;
  /** Said when the job can't be started, for no better reason. */
  failed: string;
}): { busy: boolean; jobId: string | null; error: string | null; progress: JobProgress; confirm: () => Promise<void> } {
  const [busy, setBusy] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const progress = useJobSteps(jobId);
  useEffect(() => {
    if (progress.done) onDone?.();
  }, [progress.done, onDone]);
  useEffect(() => {
    // Starting the HTTP request succeeded, but the background job did not.
    // JobSteps owns the failure text; restore both Retry and Cancel so a fast
    // remote failure cannot leave the dialog permanently busy.
    if (progress.error) setBusy(false);
  }, [progress.error]);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      setJobId((await start()).jobId);
    } catch (err) {
      setError(err instanceof Error ? err.message : failed);
      setBusy(false);
    }
  };
  return { busy, jobId, error, progress, confirm };
}
