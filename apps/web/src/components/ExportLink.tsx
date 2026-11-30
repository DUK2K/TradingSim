import { useState, type ReactNode } from 'react';
import { download, standalone } from '../api';

/**
 * Link to an export endpoint. With the local server it is a plain download
 * link; in the standalone build the file is produced in the page and saved.
 */
export function ExportLink({ url, className, children }: { url: string; className?: string; children: ReactNode }) {
  const [err, setErr] = useState<string>();
  if (!standalone) return <a className={className} href={url}>{children}</a>;
  return (
    <>
      <a
        className={className}
        href={url}
        onClick={(e) => {
          e.preventDefault();
          setErr(undefined);
          download(url).catch((x: Error) => setErr(x.message));
        }}
      >
        {children}
      </a>
      {err && <span className="small neg"> {err}</span>}
    </>
  );
}
