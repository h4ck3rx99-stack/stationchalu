import { TECHNICIANS } from "./scenario";
import type { CaseView } from "../../core/case";
import type { JobCardStatus, Technician } from "../../core/types";
import type { World } from "./world";

export interface Job {
  readonly jobCardId: string;
  readonly caseId: string;
  readonly technicianId: string;
  readonly assignedSeq: number;
  readonly assignedAt: number;
  readonly status: JobCardStatus;
}

/** Every job card in the log, oldest first, with where it stands now. */
export function jobs(world: World): readonly Job[] {
  return world.once("jobs", () => {
    const found = new Map<string, Job>();
    const update = (match: (job: Job) => boolean, status: JobCardStatus): void => {
      for (const job of found.values()) {
        if (isActive(job) && match(job)) found.set(job.jobCardId, { ...job, status });
      }
    };
    for (const event of world.events) {
      if (event.type === "technician_assigned") {
        const { jobCardId, caseId, technicianId, seq, simTime } = event;
        found.set(jobCardId, { jobCardId, caseId, technicianId, assignedSeq: seq, assignedAt: simTime, status: "en_route" });
      } else if (event.type === "technician_arrived") {
        update((job) => job.jobCardId === event.jobCardId, "on_site");
      } else if (event.type === "technician_sign_off") {
        update((job) => job.caseId === event.caseId && job.technicianId === event.technicianId, "done");
      } else if ("evidence" in event && world.closings.some((closing) => closing.seq === event.seq)) {
        // One who is there has done the work, even if nobody asked for a sign-off.
        update((job) => job.caseId === event.caseId && job.status === "on_site", "done");
        update((job) => job.caseId === event.caseId, "cancelled");
      }
    }
    return [...found.values()];
  });
}

export function isActive(job: Job): boolean {
  return job.status === "assigned" || job.status === "en_route" || job.status === "on_site";
}

export function activeJob(world: World, view: CaseView): Job | undefined {
  return jobs(world).findLast((job) => job.caseId === view.caseId && isActive(job));
}

/** Technicians, busy while they have an active job. */
export function technicians(world: World): Technician[] {
  const busy = new Set(jobs(world).filter(isActive).map((job) => job.technicianId));
  return TECHNICIANS.map((technician) => ({ ...technician, available: !busy.has(technician.id) }));
}
