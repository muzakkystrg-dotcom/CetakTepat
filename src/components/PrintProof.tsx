export function PrintProof() {
  return (
    <svg aria-hidden="true" className="print-proof" viewBox="0 0 260 158" width="260" height="158" fill="none">
      <defs>
        <pattern id="proof-screen" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(30)">
          <circle cx="2" cy="2" r="1.1" fill="currentColor" />
        </pattern>
      </defs>
      <ellipse cx="130" cy="139" rx="109" ry="9" fill="url(#proof-screen)" opacity=".25" />
      <g stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
        <path d="M39 105V55l20-21h142l20 21v50z" fill="#d2cec2" />
        <path d="M65 41h130" strokeWidth="5" />
        <path d="M75 41 69 6h122l-6 35Z" fill="white" />
        <path d="M83 17h48m-47 6h64m-63 6h34" strokeWidth="1.4" />
        <path d="M156 15h21v16h-21z" fill="url(#proof-screen)" stroke="none" />
        <rect x="36" y="52" width="188" height="69" rx="7" fill="currentColor" />
        <rect x="36" y="52" width="188" height="60" rx="6" fill="#fffdf6" />
        <path d="M36 76h188M46 64h27" />
        <rect x="175" y="59" width="21" height="10" rx="1" fill="var(--spot)" />
        <circle cx="207" cy="64" r="3" fill="currentColor" />
        <rect x="54" y="86" width="152" height="22" rx="3" fill="currentColor" />
        <path d="M73 92h114l18 54H55z" fill="#d2cec2" />
        <path d="M73 92h114l16 50H57z" fill="white" />
        <path d="M79 92h102l13 43H66Z" fill="var(--spot)" stroke="none" />
        <path d="m66 135 49-43h31l-49 43Zm60 0 49-43h6l9 30-15 13Z" stroke="none" fill="url(#proof-screen)" />
        <ellipse cx="132" cy="113" rx="22" ry="16" fill="currentColor" stroke="none" />
        <path d="M66 91h128" strokeWidth="3" />
        <path d="M7 85h17M15 77v16m208-66h18m-9-9v18" strokeWidth="1.25" />
        <circle cx="232" cy="27" r="5" strokeWidth="1.25" />
      </g>
    </svg>
  );
}
