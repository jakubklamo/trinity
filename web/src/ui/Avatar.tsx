import { useState } from 'react';

/** Profile picture, or the first two letters of the name. */
export function Avatar({ user, size = 30 }: { user: { username: string; avatar?: string | null }; size?: number }) {
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size, fontSize: Math.round(size * 0.4), borderRadius: Math.round(size * 0.27) };
  if (user.avatar && !broken) return <img className="avatar" style={style} src={user.avatar} alt="" onError={() => setBroken(true)} />;
  return <span className="avatar" style={style}>{user.username.slice(0, 2)}</span>;
}
