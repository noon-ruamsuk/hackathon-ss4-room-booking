// Component kit: the only place that owns the look. Pages import from here and hold layout + wiring only.
// Brand font, self-hosted (no Google Fonts request: no third-party dependency, strict CSP, no visitor IP to Google).
// Each file holds Thai + Latin subsets split by unicode-range, so browsers fetch only what a page uses.
import '@fontsource/ibm-plex-sans-thai/400.css';
import '@fontsource/ibm-plex-sans-thai/500.css';
import '@fontsource/ibm-plex-sans-thai/600.css';
import '@fontsource/ibm-plex-sans-thai/700.css';
import './theme/tokens.css';
import './theme/base.css';
import './kit.css';

export { Alert, type AlertTone } from './Alert.tsx';
export { Badge, StatusBadge, STATUS_PRESENTATION, primaryStatusOf, customerStatusOf, type BadgeTone, type StatusKey } from './Badge.tsx';
export { Button, ButtonGroup, type ButtonProps, type ButtonVariant } from './Button.tsx';
export { Card, CardHead } from './Card.tsx';
export { Dialog, type DialogProps } from './Dialog.tsx';
export { ErrorSummary, type SummaryItem } from './ErrorSummary.tsx';
export { TextField, TextAreaField, SelectField, Checkbox, DateField } from './Field.tsx';
export { Icon, type IconName } from './Icon.tsx';
export { LoadErrorPanel, StaleDataBanner, OfflineBanner, EmptyState, PageTitle, LiveRegion } from './Panels.tsx';
export { Popover } from './Popover.tsx';
export { RadioChips, OptionTiles, type ChipOption, type TileOption, type TileTone } from './RadioChips.tsx';
export { Skeleton, LoadingStatus, useDelayedSkeleton, SKELETON_DELAY_MS, SKELETON_MIN_MS } from './Skeleton.tsx';
export { Spinner } from './Spinner.tsx';
export { StickyBar } from './StickyBar.tsx';
export { Switch } from './Switch.tsx';
export { Tabs, TabPanel, SegmentedToggle, type TabItem } from './Tabs.tsx';
export { ToastProvider, useToast, type ToastInput } from './Toast.tsx';
export { ComboField, type ComboFieldProps, type ComboOption } from './Combo.tsx';
export { ThaiDateInput, formatThaiDate, parseThaiDate, type ThaiDateInputProps } from './DateInput.tsx';
