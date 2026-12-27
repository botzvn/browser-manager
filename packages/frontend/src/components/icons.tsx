import * as React from "react";


export function GoogleIcon({ className, ...props }: React.SVGProps<SVGSVGElement>) {
  return (
    <svg className={className} viewBox="0 0 24 24" {...props}>
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
    </svg>
  );
}


export function VNFlag({ className, ...props }: React.SVGProps<SVGSVGElement>) {
  return (
    <svg className={className} xmlns="http://www.w3.org/2000/svg" id="flag-icons-vn" viewBox="0 0 640 480" {...props}>
      <defs>
        <clipPath id="vn-a">
          <path fillOpacity=".7" d="M-85.3 0h682.6v512H-85.3z" />
        </clipPath>
      </defs>
      <g fillRule="evenodd" clipPath="url(#vn-a)" transform="translate(80)scale(.9375)">
        <path fill="#da251d" d="M-128 0h768v512h-768z" />
        <path fill="#ff0" d="M349.6 381 260 314.3l-89 67.3L204 272l-89-67.7 110.1-1 34.2-109.4L294 203l110.1.1-88.5 68.4 33.9 109.6z" />
      </g>
    </svg>
  );
}


export function GBFlag({ className, ...props }: React.SVGProps<SVGSVGElement>) {
  return (
    <svg className={className} xmlns="http://www.w3.org/2000/svg" id="flag-icons-gb" viewBox="0 0 640 480" {...props}>
      <path fill="#012169" d="M0 0h640v480H0z" />
      <path fill="#FFF" d="m75 0 244 181L562 0h78v62L400 241l240 178v61h-80L320 301 81 480H0v-60l239-178L0 64V0z" />
      <path fill="#C8102E" d="m424 281 216 159v40L369 281zm-184 20 6 35L54 480H0zM640 0v3L391 191l2-44L590 0zM0 0l239 176h-60L0 42z" />
      <path fill="#FFF" d="M241 0v480h160V0zM0 160v160h640V160z" />
      <path fill="#C8102E" d="M0 193v96h640v-96zM273 0v480h96V0z" />
    </svg>
  );
}


export function BotzvnLogo(props: React.SVGProps<SVGSVGElement>) {
  const gradientId = React.useId();

  return (
    <svg viewBox="0 0 537 612" fill="none" xmlns="http://www.w3.org/2000/svg" {...props}>
      <path
        d="M249 44C249 32.3305 244.364 21.1389 236.113 12.8873C227.861 4.6357 216.67 0 205 0H318C340.711 5.67436e-05 355.561 2.05906 367.353 5.50037C379.145 8.94167 388.983 12.6473 399.547 20.4268C410.11 28.2063 419.497 38.8805 427.171 51.8399C434.846 64.7993 440.657 79.7901 444.274 95.9565C447.891 112.123 449.789 133.973 448.689 153.344C447.589 172.714 443.91 191.576 437.862 208.852C431.814 226.127 423.516 241.479 413.441 254.03C403.367 266.581 391.713 276.085 379.145 282C415.357 284.373 468.319 303.979 496.038 336.506C523.758 369.034 538.064 411.817 535.81 455.445C533.556 499.074 514.925 539.972 484.017 569.144C453.11 598.316 412.456 613.372 371 611H138L354 394H234L327.609 278H249V44Z"
        fill={`url(#${gradientId})`}
      />
      <path
        d="M50 0H205C216.67 0 227.861 4.6357 236.113 12.8873C244.364 21.1389 249 32.3305 249 44V278H50C36.7392 278 24.0215 272.732 14.6447 263.355C5.26783 253.979 0 241.261 0 228V50C0 36.7392 5.26783 24.0215 14.6447 14.6447C24.0215 5.26783 36.7392 0 50 0Z"
        fill="#156EFE"
      />
      <path
        d="M50 310H253L158 426H278L94 611H50C43.4339 611 36.9321 609.707 30.8658 607.194C24.7996 604.681 19.2876 600.998 14.6447 596.355C10.0017 591.712 6.31877 586.2 3.80603 580.134C1.2933 574.068 0 567.566 0 561V360C0 346.739 5.26783 334.021 14.6447 324.645C24.0215 315.268 36.7392 310 50 310Z"
        fill="#156EFE"
      />
      <defs>
        <linearGradient id={gradientId} x1="138" y1="-7.01953" x2="138" y2="611.244" gradientUnits="userSpaceOnUse">
          <stop stopColor="#71B9FF" />
          <stop offset="1" stopColor="#348DFE" />
        </linearGradient>
      </defs>
    </svg>
  );
}
