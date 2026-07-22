"use client";

import { useState, useEffect, useCallback } from "react";
import { ensureOrientationPermission } from "@/lib/permissions/permissions";

interface HouseNumberDisplayProps {
  open: boolean;
  onClose: () => void;
  houseNumber: string;
  streetName?: string;
  lateralId?: string;
  branchId?: string;
}

function getQuadrant(beta: number, gamma: number): number {
  if (Math.abs(gamma) > Math.abs(beta)) {
    return gamma > 0 ? -90 : 90;
  }
  return beta > 0 ? 0 : 180;
}

export function HouseNumberDisplay({
  open,
  onClose,
  houseNumber,
  streetName,
  lateralId,
  branchId,
}: HouseNumberDisplayProps) {
  const [rotation, setRotation] = useState(0);

  const handleOrientation = useCallback((e: DeviceOrientationEvent) => {
    if (e.beta === null || e.gamma === null) return;
    const q = getQuadrant(e.beta, e.gamma);
    setRotation((prev) => (prev !== q ? q : prev));
  }, []);

  useEffect(() => {
    if (!open) return;
    let unmounted = false;
    void ensureOrientationPermission().then((granted) => {
      if (unmounted || !granted) return;
      window.addEventListener("deviceorientation", handleOrientation);
    });
    return () => {
      unmounted = true;
      window.removeEventListener("deviceorientation", handleOrientation);
    };
  }, [open, handleOrientation]);

  if (!open || !houseNumber) return null;

  const isLandscape = Math.abs(rotation) === 90;
  const len = houseNumber.length;
  const unit = isLandscape ? "vh" : "vw";
  const fontSize = `${Math.min(110 / Math.max(len, 1), 50)}${unit}`;
  const subtitleSize = isLandscape ? "4vh" : "4vw";

  const subtitle = [streetName, lateralId, branchId].filter(Boolean).join(" · ");

  return (
    <div
      className="fixed inset-0 z-[60] bg-black cursor-pointer select-none"
      onClick={onClose}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Escape" || e.key === " ") onClose();
      }}
    >
      <div
        className="flex flex-col items-center justify-center"
        style={{
          position: "absolute",
          top: "50%",
          left: "50%",
          width: isLandscape ? "100vh" : "100vw",
          height: isLandscape ? "100vw" : "100vh",
          transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
          transition: "transform 0.3s ease",
        }}
      >
        <div
          className="text-white font-bold leading-none tracking-wider text-center px-4"
          style={{ fontSize }}
        >
          {houseNumber}
        </div>
        {subtitle && (
          <div
            className="text-white/60 font-medium tracking-wide text-center"
            style={{ fontSize: subtitleSize, marginTop: "2vh" }}
          >
            {subtitle}
          </div>
        )}
        <div
          className="absolute text-white/30 text-xs"
          style={{ bottom: isLandscape ? "auto" : "16px", marginTop: isLandscape ? "8vh" : "0" }}
        >
          Tap anywhere to close
        </div>
      </div>
    </div>
  );
}
