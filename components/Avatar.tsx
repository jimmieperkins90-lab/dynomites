// Sleeper profile photo for a manager. `avatar` is the avatar id stored on
// managers.avatar; Sleeper serves the image from its CDN. Falls back to an
// initial in a circle when a manager has no photo.
export function Avatar({
  avatar,
  name,
  size = 28,
}: {
  avatar: string | null | undefined;
  name: string;
  size?: number;
}) {
  const style = { width: size, height: size, minWidth: size } as const;
  if (!avatar) {
    return (
      <span
        className="inline-flex items-center justify-center rounded-full bg-[rgba(32,32,15,0.12)] font-mono text-[11px] uppercase text-[rgba(32,32,15,0.6)] shrink-0"
        style={style}
        aria-hidden="true"
      >
        {name.trim().charAt(0)}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={avatar.startsWith("http") ? avatar : `https://sleepercdn.com/avatars/thumbs/${avatar}`}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      className="rounded-full object-cover shrink-0 bg-[rgba(32,32,15,0.08)]"
      style={style}
    />
  );
}
