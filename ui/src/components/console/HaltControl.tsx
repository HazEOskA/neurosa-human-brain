import { OctagonX } from "lucide-react";
import { useState } from "react";

import { Btn } from "@/components/neurosa/ui";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { activeStops } from "@/lib/neurosa-store";

import { resumeAll, stopAll } from "./actions";

/** STOP jest jednym kliknięciem. WZNÓW wymaga osobnego, świadomego potwierdzenia człowieka. */
export function HaltControl({
  halted,
  stopLabel,
  resumeLabel,
  className,
}: {
  halted: boolean;
  stopLabel: string;
  resumeLabel: string;
  className?: string;
}) {
  const [seen, setSeen] = useState<string[] | null>(null);

  if (!halted) {
    return (
      <Btn variant="danger" className={className} onClick={() => void stopAll()}>
        <OctagonX /> {stopLabel}
      </Btn>
    );
  }
  return (
    <>
      <Btn
        variant="primary"
        className={className}
        onClick={() => {
          void activeStops().then(setSeen);
        }}
      >
        <OctagonX /> {resumeLabel}
      </Btn>
      <AlertDialog
        open={seen !== null}
        onOpenChange={(open) => {
          if (!open) setSeen(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Wznowić system?</AlertDialogTitle>
            <AlertDialogDescription>
              Po wznowieniu agenci znów będą mogli zapisywać i wykonywać akcje. Potwierdź, że to Twoja świadoma decyzja.
              Jeśli w międzyczasie ktoś ponownie naciśnie STOP, system pozostanie zatrzymany.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Zostaw zatrzymany</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (seen) void resumeAll(seen);
              }}
            >
              Wznawiam system
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
