import preview from "@/assets/clarit-coupe.webp?url";

export function publicPageHead(path: "/" | "/demo", title: string, description: string) {
  const origin =
    import.meta.env.VITE_PUBLIC_SITE_ORIGIN || "https://inspectos.kalindimarketing.com";
  const url = new URL(path, origin).href;
  const image = new URL(preview, origin).href;
  const imageAlt = "Blue coupe from the ClaritAuto interactive inspection";
  return {
    links: [{ rel: "canonical", href: url }],
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "ClaritAuto" },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:url", content: url },
      { property: "og:image", content: image },
      { property: "og:image:type", content: "image/webp" },
      { property: "og:image:width", content: "1536" },
      { property: "og:image:height", content: "1024" },
      { property: "og:image:alt", content: imageAlt },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: title },
      { name: "twitter:description", content: description },
      { name: "twitter:image", content: image },
      { name: "twitter:image:alt", content: imageAlt },
    ],
  };
}

export function privatePageHead(title: string, description: string) {
  return {
    meta: [
      { title },
      { name: "description", content: description },
      { name: "robots", content: "noindex, nofollow" },
    ],
  };
}
