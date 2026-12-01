export interface AssistantAvatarProps {
  size?: number;
  className?: string;
  src?: string;
}

export function AssistantAvatar({
  size = 48,
  className,
  src = '/images/assistant-avatar.jpg',
}: AssistantAvatarProps) {
  return (
    <img
      alt=""
      aria-hidden="true"
      className={className}
      decoding="async"
      draggable={false}
      height={size}
      loading="eager"
      src={src}
      style={{
        width: size,
        height: size,
        objectFit: 'cover',
        objectPosition: 'center 30%',
        borderRadius: '9999px',
        display: 'block',
      }}
      width={size}
    />
  );
}
