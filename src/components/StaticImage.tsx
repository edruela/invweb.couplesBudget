import { getImageProps, type ImageProps } from "next/image";

/**
 * A plain <img> for an imported image, without the `style="color:transparent"` that next/image
 * renders: the Content-Security-Policy (src/lib/content-security-policy.ts) blocks inline style
 * attributes in production. Same props as next/image; works in server and client components.
 */
export function StaticImage(props: ImageProps) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { style, ...imgProps } = getImageProps(props).props;
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- alt comes from props
  return <img {...imgProps} />;
}
