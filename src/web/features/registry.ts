// Feature registry contract. The core (App, StaffShell) iterates registered features and never names one.
// A feature plugs in with ONE line in ./index.ts and is gated by a flag from the session `features`.
// Removing a feature = delete its folder + its line in ./index.ts.
import type { ComponentType, LazyExoticComponent, ReactNode } from 'react';
import type { FeatureFlags } from '../../contracts/api-types.ts';
import type { IconName } from '../../ui/index.ts';

export interface FeatureRoute {
  pattern: string;
  title: string;
  component: LazyExoticComponent<ComponentType>;
}

export interface StaffFeature {
  id: string;
  /** Feature flag check against GET /api/staff/session `features`. */
  enabled: (flags: FeatureFlags) => boolean;
  /** Wraps the staff area (state shared by the header item and pages). */
  Provider?: ComponentType<{ children: ReactNode }>;
  /** Rendered in the staff header, right side (e.g. the bell). */
  HeaderItem?: ComponentType;
  /** Rendered once inside the staff <main>, above the page (e.g. a "new items" pill). */
  PageOverlay?: ComponentType;
  /** Extra staff routes owned by the feature. */
  routes?: readonly FeatureRoute[];
  /** Links a feature adds to the staff nav. */
  navLinks?: readonly { to: string; label: string; icon?: IconName }[];
}
