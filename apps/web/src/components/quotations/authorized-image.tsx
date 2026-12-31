import { useEffect, useState } from 'react';
import axios from 'axios';
import { apiClient } from '@/services/api-client';

const fallbackApiBaseUrl =
  typeof window !== 'undefined'
    ? `${window.location.protocol}//${window.location.hostname}:4000/api`
    : 'http://localhost:4000/api';

function fetchAuthorizedBlob(apiPath: string): Promise<Blob> {
  if (apiPath.startsWith('/portal/')) {
    const portalToken =
      typeof window !== 'undefined' ? localStorage.getItem('customer_portal_token') : null;
    const baseURL = import.meta.env.VITE_API_URL ?? fallbackApiBaseUrl;
    return axios
      .get<Blob>(apiPath, {
        baseURL,
        responseType: 'blob',
        headers: portalToken ? { Authorization: `Bearer ${portalToken}` } : undefined,
      })
      .then((res) => res.data);
  }
  return apiClient.get<Blob>(apiPath, { responseType: 'blob' }).then((res) => res.data);
}

export function AuthorizedImage({
  apiPath,
  alt,
  className,
}: {
  apiPath: string;
  alt: string;
  className?: string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setFailed(false);
    setSrc(null);
    void fetchAuthorizedBlob(apiPath)
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [apiPath]);

  if (failed) {
    return (
      <div className="flex h-24 w-full items-center justify-center rounded border border-rose-200 bg-rose-50 px-2 text-center text-[11px] text-rose-700">
        Image unavailable
      </div>
    );
  }
  if (!src) {
    return (
      <div className="flex h-24 w-full animate-pulse items-center justify-center rounded border border-slate-200 bg-slate-100 text-[11px] text-slate-400">
        Loading…
      </div>
    );
  }
  return <img src={src} alt={alt} className={className} />;
}

