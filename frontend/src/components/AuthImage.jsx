import { useEffect, useState } from 'react';
import { ImageOff, Loader2 } from 'lucide-react';
import { auth } from '../services/firebase';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');

export function AuthImage({ src, alt, className = '' }) {
  const isProtectedApiImage = Boolean(src && src.startsWith('/api/'));
  const [objectUrl, setObjectUrl] = useState(isProtectedApiImage ? '' : src || '');
  const [loading, setLoading] = useState(isProtectedApiImage);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!src) {
      setObjectUrl('');
      setLoading(false);
      return undefined;
    }
    if (!isProtectedApiImage) {
      setObjectUrl(src);
      setLoading(false);
      setFailed(false);
      return undefined;
    }

    let active = true;
    let createdUrl = '';
    setLoading(true);
    setFailed(false);

    (async () => {
      try {
        const headers = {};
        if (auth?.currentUser) {
          const token = await auth.currentUser.getIdToken();
          headers.Authorization = `Bearer ${token}`;
        }
        const res = await fetch(`${API_BASE}${src}`, { headers });
        if (!res.ok) throw new Error('Image fetch failed');
        const blob = await res.blob();
        createdUrl = URL.createObjectURL(blob);
        if (active) setObjectUrl(createdUrl);
      } catch {
        if (active) setFailed(true);
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [src, isProtectedApiImage]);

  if (!src) return null;

  if (loading) {
    return (
      <div className={`flex items-center justify-center bg-oat-light text-teal min-h-[140px] ${className}`}>
        <Loader2 className="w-5 h-5 animate-spin" />
      </div>
    );
  }

  if (failed || !objectUrl) {
    return (
      <div className={`flex flex-col items-center justify-center gap-1.5 bg-oat-light text-greige-dark min-h-[140px] text-xs font-semibold ${className}`}>
        <ImageOff className="w-5 h-5" />
        <span>Photograph unavailable</span>
      </div>
    );
  }

  return <img src={objectUrl} alt={alt} className={className} />;
}
