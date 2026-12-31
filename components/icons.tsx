import type { ReactNode, SVGProps } from "react";

type IconProps = Omit<SVGProps<SVGSVGElement>, "children">;

/** Every icon sits beside words, so all of them are hidden from screen readers. */
function icon(children: ReactNode) {
  return function Icon(props: IconProps) {
    return (
      <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth="2.2"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...props}>
        {children}
      </svg>
    );
  };
}

export const BoltIcon = icon(<path d="M13 2 5 13.5h6L10 22l9-12.5h-6.5z" fill="currentColor" stroke="none" />);
export const CheckIcon = icon(<path d="m4.5 12.5 5 5 10-11" strokeWidth="3" />);
export const CrossIcon = icon(<path d="m6 6 12 12M18 6 6 18" strokeWidth="3" />);
export const QuestionIcon = icon(<><path d="M8.5 9a3.5 3.5 0 1 1 5 3.2c-1 .5-1.5 1-1.5 2.3" /><path d="M12 18.4v.1" strokeWidth="3" /></>);
export const WaitIcon = icon(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>);
export const FullIcon = icon(<><rect x="6" y="5" width="12" height="16" rx="2" fill="currentColor" /><path d="M10 2.6h4" strokeWidth="3" /></>);
export const EmptyIcon = icon(<rect x="5" y="4" width="14" height="16" rx="2" strokeDasharray="3 3" />);
export const LampOffIcon = icon(<><circle cx="12" cy="12" r="8" /><path d="m6.5 17.5 11-11" /></>);
export const WarningIcon = icon(<><path d="M12 3.5 2.5 20h19z" /><path d="M12 10v4.5M12 17.4v.1" strokeWidth="2.6" /></>);
export const UpIcon = icon(<path d="M12 19V6m-5.5 5L12 5.5 17.5 11" strokeWidth="2.8" />);
export const DownIcon = icon(<path d="M12 5v13m-5.5-5 5.5 5.5 5.5-5.5" strokeWidth="2.8" />);
export const SameIcon = icon(<path d="M6 12h12" strokeWidth="2.8" />);
export const SpeakerIcon = icon(<><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor" /><path d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11" /></>);
export const StopIcon = icon(<rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor" stroke="none" />);
export const PhoneIcon = icon(<><rect x="6.5" y="2.5" width="11" height="19" rx="2.5" /><path d="M10.5 18.5h3" /></>);
export const CallIcon = icon(<path d="M6 3.5h3.5l1.7 4.6-2.2 1.6a12 12 0 0 0 5.3 5.3l1.6-2.2 4.6 1.7V18a2.6 2.6 0 0 1-2.8 2.6A15.6 15.6 0 0 1 3.4 6.3 2.6 2.6 0 0 1 6 3.5z" fill="currentColor" stroke="none" />);
export const StationIcon = icon(<><rect x="3.5" y="3.5" width="17" height="17" rx="2" /><path d="M12 3.5v17M3.5 12h17" /></>);
export const CaseIcon = icon(<><path d="M5 3.5h14v17H5z" /><path d="m8.5 9 1.4 1.4L12.5 8M8.5 15l1.4 1.4 2.6-2.4M15 9.5h1M15 15.5h1" /></>);
export const WrenchIcon = icon(<path d="M14.5 6.5a4.2 4.2 0 0 1 5.3-2.6L17 6.7l.4 2 2 .4 2.6-2.7a4.2 4.2 0 0 1-5.7 5L8.4 19.6a2.2 2.2 0 0 1-3.1-3.1l8-7.9a4.2 4.2 0 0 1 1.2-2.1z" />);
export const RiderIcon = icon(<><circle cx="6" cy="17" r="3" /><circle cx="18" cy="17" r="3" /><path d="M6 17h6l3-7h-4M15 10l3 7M14 6h3" /></>);
export const HandIcon = icon(<path d="M8 12V5.5a1.5 1.5 0 0 1 3 0V11m0-1V4a1.5 1.5 0 0 1 3 0v7m0-5a1.5 1.5 0 0 1 3 0v8.5c0 3.5-2 6-5.5 6-3 0-4.3-1.3-5.7-3.8L3.6 13a1.5 1.5 0 0 1 2.5-1.5L8 14" />);
export const NoTouchIcon = icon(<><path d="M8 12V6a1.5 1.5 0 0 1 3 0v5m0-1V4.500a1.5 1.5 0 0 1 3 0V11m0-5a1.5 1.5 0 0 1 3 0v8.500c0 3.5-2 5.5-5.5 5.5-3 0-4.3-1.3-5.7-3.800L4 13" /><path d="m3 3 18 18" strokeWidth="3" /></>);
export const LeaveIcon = icon(<><circle cx="9" cy="4.5" r="2" fill="currentColor" stroke="none" /><path d="m6 21 2.5-6-1-5 3.5-1 2 3h3M8.5 15l3 2 .5 4M18 5v14M21 5v14" /></>);

/** One per item of the stored hazard list, by its id. */
export const HAZARD_ICONS: Readonly<Record<string, ReturnType<typeof icon>>> = {
  fire_or_smoke: icon(<path d="M12 2.500c.5 3.5 5.5 5.5 5.5 11a5.5 5.5 0 0 1-11 0c0-2.200 1-3.600 2-4.7.2 1.5.8 2.3 1.7 2.700C9.8 8 10.8 5 12 2.500z" fill="currentColor" />),
  burning_smell: icon(<path d="M4 9c2-2 4-2 6 0s4 2 6 0 3-2 4-1M4 14c2-2 4-2 6 0s4 2 6 0 3-2 4-1M4 19c2-2 4-2 6 0s4 2 6 0 3-2 4-1" />),
  sparks: icon(<><path d="M12 2v5M12 17v5M2 12h5M17 12h5M5 5l3.5 3.500M15.5 15.5 19 19M19 5l-3.5 3.500M8.5 15.5 5 19" /><circle cx="12" cy="12" r="1.8" fill="currentColor" /></>),
  swollen_or_hot: icon(<><path d="M7 6c-3 4-3 9 0 13h7c3-4 3-9 0-13z" /><path d="M9 3h3M20.5 5v8" /><circle cx="20.5" cy="16.5" r="1.8" fill="currentColor" /></>),
  leaking_battery: icon(<><rect x="5" y="5" width="9" height="13" rx="1.5" /><path d="M8 2.500h3" /><path d="M18.5 11c1.7 2.5 2.5 3.7 2.5 5a2.5 2.5 0 0 1-5 0c0-1.3.8-2.5 2.5-5z" fill="currentColor" /></>),
  water: icon(<path d="M12 2.800c4 5 6 8 6 11.200a6 6 0 0 1-12 0c0-3.200 2-6.200 6-11.200z" fill="currentColor" />),
  electric_shock: icon(<><path d="M12.5 6 8.5 12.500h3l-1 5.5 5-7h-3.200z" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="9.5" /></>),
};
