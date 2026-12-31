import { useId } from "react";

// Paths and offsets are in the same 670 × 502 illustration coordinates.
// Back-to-front order keeps the frame behind the body and the near wheels in front.
const parts = [
  {
    name: "far front wheel",
    x: 54,
    y: -50,
    path: "M48 358 Q47 311 84 312 Q123 310 121 358 Q118 406 85 405 Q48 406 48 358",
  },
  {
    name: "far rear wheel",
    x: 40,
    y: -72,
    path: "M268 318 Q270 271 297 272 Q328 272 326 314 L321 324 L272 334 Z",
  },
  {
    name: "chassis",
    x: 16,
    y: -98,
    path: "M125 400 L124 365 145 351 149 331 184 327 205 344 251 328 270 334 290 325 331 319 341 301 357 300 378 282 401 277 436 284 497 290 532 310 529 365 433 370 385 374 363 387 314 401 311 436 217 424 Z",
  },
  {
    name: "body",
    x: 0,
    y: 40,
    path: "M73 256 L78 243 77 214 Q101 185 194 175 L194 182 223 173 249 154 295 92 Q336 64 444 74 L573 114 583 114 Q600 139 580 156 L543 168 535 179 505 180 486 226 334 277 320 264 289 260 275 262 253 292 Q228 308 100 282 Z",
  },
  {
    name: "engine",
    x: -5,
    y: 99,
    path: "M128 141 L128 124 138 118 138 107 162 102 162 88 Q192 80 218 88 L218 98 Q251 99 249 126 L238 140 230 161 205 166 199 173 177 177 159 174 158 169 143 170 138 153 Z",
  },
  {
    name: "hood",
    x: -4,
    y: 150,
    path: "M58 76 Q111 26 187 30 Q242 32 296 47 L281 58 267 51 Q162 61 144 93 Z",
  },
  {
    name: "door",
    x: -115,
    y: 5,
    path: "M513 222 L519 221 544 170 551 165 605 155 609 197 619 200 Q630 216 613 269 L514 297 511 280 Z",
  },
  {
    name: "near rear wheel",
    x: -49,
    y: -99,
    path: "M541 364 Q543 311 578 312 Q618 311 615 357 Q612 411 578 410 Q540 410 541 364",
  },
  {
    name: "near front wheel",
    x: -78,
    y: -106,
    path: "M349 430 Q349 379 389 374 Q440 370 438 426 Q435 481 394 482 Q348 482 349 430",
  },
];

function ease(t: number) {
  const u = Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u);
}

export function Vehicle({ progress }: { progress: number }) {
  const id = useId();
  const zoom = ease(progress / 0.14);
  const open = ease((progress - 0.11) / 0.83);
  const reveal = ease((progress - 0.11) / 0.09);
  const guides = ease((progress - 0.94) / 0.06);
  return (
    <svg
      viewBox="0 0 670 502"
      className="vehicle"
      role="img"
      aria-label={
        progress === 0
          ? "Assembled blue coupe"
          : "Blue coupe with its hood, engine, door, chassis and wheels separating"
      }
    >
      <defs>
        <g id={id}>
          {parts.map((part, index) => (
            <path
              key={part.name}
              d={part.path}
              fill={index === 3 ? "#527a92" : index === 4 ? "#304b5c" : "#d9e5ec"}
              stroke="#28485a"
              strokeWidth="2"
              strokeLinejoin="round"
            />
          ))}
        </g>
        {parts.map((part) => (
          <clipPath key={part.name} id={id + part.name.replaceAll(" ", "-")}>
            <path d={part.path} />
          </clipPath>
        ))}
      </defs>
      {reveal > 0 && progress < 1 && (
        <g>
          <g opacity={open * (1 - guides)} stroke="#72839b" strokeDasharray="4 4" strokeWidth="1.4">
            <path
              d={`M118 ${78 + 150 * (1 - open)} V${211 + 40 * (1 - open)} M224 ${293 + 40 * (1 - open)} V${347 - 98 * (1 - open)} M406 ${247 + 40 * (1 - open)} V${296 - 98 * (1 - open)}`}
            />
            <path
              d={`M${297 + 16 * (1 - open)} ${414 - 98 * (1 - open)} L${390 - 78 * (1 - open)} ${430 - 106 * (1 - open)} M${520 + 16 * (1 - open)} ${347 - 98 * (1 - open)} L${572 - 49 * (1 - open)} ${360 - 99 * (1 - open)}`}
            />
          </g>
          {parts.map((part) => (
            <use
              key={part.name}
              href={"#" + id}
              clipPath={`url(#${id + part.name.replaceAll(" ", "-")})`}
              transform={`translate(${part.x * (1 - open)} ${part.y * (1 - open)})`}
            />
          ))}
        </g>
      )}
      <use
        href={"#" + id}
        opacity={1 - reveal}
        transform={`translate(${67 * zoom} ${40 * zoom}) scale(${1 - 0.2 * zoom})`}
      />
      <use href={"#" + id} opacity={guides} />
    </svg>
  );
}
