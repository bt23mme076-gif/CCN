'use client';

import AvailabilityControl from '@/components/AvailabilityControl';

// Website on/off: the Telegram availability check, quick open/close and the
// per-MSO pause switches, on their own page so Pending stays about activations.
export default function OnlineRechargePage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-white mb-1">Online Recharge</h1>
        <p className="text-gray-400 text-sm">Turn website recharges on or off, pause an MSO while its portal is down, and set up the Telegram check.</p>
      </div>
      <AvailabilityControl settingsOpen />
    </div>
  );
}
