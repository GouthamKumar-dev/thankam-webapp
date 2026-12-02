import {
  ArrowRight,
  Camera,
  ChevronLeft,
  ChevronRight,
  Film,
  Image as ImageIcon,
  PlayCircle,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CustomerEmpty, CustomerFooter, CustomerHeader } from './customer-layout';
import { customerPortalService } from '@/features/customer-portal/customer-portal.service';
import { toMediaUrl } from '@/utils/media-url';

type WebsiteContent = Awaited<ReturnType<typeof customerPortalService.websiteContent>>;
type GalleryItem = WebsiteContent['gallery'][number];
type GalleryFilter = 'ALL' | 'IMAGE' | 'VIDEO';

const FILTERS: Array<{ value: GalleryFilter; label: string; icon: LucideIcon }> = [
  { value: 'ALL', label: 'All media', icon: Camera },
  { value: 'IMAGE', label: 'Photos', icon: ImageIcon },
  { value: 'VIDEO', label: 'Videos', icon: Film },
];

export function CustomerGalleryPage() {
  const [company, setCompany] = useState<WebsiteContent['company'] | null>(null);
  const [items, setItems] = useState<GalleryItem[]>([]);
  const [filter, setFilter] = useState<GalleryFilter>('ALL');
  const [selected, setSelected] = useState<GalleryItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let active = true;

    void customerPortalService
      .websiteContent()
      .then((content) => {
        if (!active) return;
        setCompany(content.company);
        setItems(content.gallery);
      })
      .catch(() => {
        if (active) setLoadFailed(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const visibleItems = useMemo(
    () => items.filter((item) => filter === 'ALL' || item.type === filter),
    [filter, items],
  );
  const photoCount = items.filter((item) => item.type === 'IMAGE').length;
  const videoCount = items.filter((item) => item.type === 'VIDEO').length;

  useEffect(() => {
    if (!selected) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelected(null);
      } else if (event.key === 'ArrowRight') {
        setSelected((current) => adjacentItem(visibleItems, current, 1));
      } else if (event.key === 'ArrowLeft') {
        setSelected((current) => adjacentItem(visibleItems, current, -1));
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [selected, visibleItems]);


  return (
    <div className="customer-page">
      <CustomerHeader companyName={company?.name} logoUrl={company?.logoUrl ? toMediaUrl(company.logoUrl) : undefined} />
      <main className="customer-container customer-main">
        <section className="customer-hero customer-gallery-hero">
          <div className="customer-hero-copy">
            <p className="customer-hero-eyebrow">Thankam Events</p>
            <h1>Event gallery</h1>
            <p>See the celebrations we’ve catered, from traditional Kerala feasts to wedding receptions.</p>
            <div className="customer-hero-actions">
              <Link to="/customer/portal" className="customer-button customer-button-secondary">
                Plan your event <ArrowRight size={15} aria-hidden="true" />
              </Link>
            </div>
          </div>
          <div className="customer-hero-media">
            <img src="/assets/img/event-marriage.jpg" alt="Couple exchanging rings during a wedding ceremony" fetchPriority="high" />
          </div>
        </section>

        <div className="customer-gallery-controls">
          <div className="customer-filter-row" role="group" aria-label="Filter gallery">
            {FILTERS.map(({ value, label, icon: Icon }) => {
              const count = value === 'ALL' ? items.length : value === 'IMAGE' ? photoCount : videoCount;
              return (
                <button
                  key={value}
                  type="button"
                  className="customer-filter"
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value)}
                >
                  <Icon size={15} aria-hidden="true" />
                  {label}
                  {!loading && !loadFailed && <span className="customer-filter-count">{count}</span>}
                </button>
              );
            })}
          </div>
          {!loading && !loadFailed && (
            <p className="customer-gallery-count" role="status">
              {visibleItems.length} {visibleItems.length === 1 ? 'item' : 'items'}
            </p>
          )}
        </div>

        {loading ? (
          <div className="customer-gallery-grid" aria-label="Loading gallery" aria-busy="true">
            {Array.from({ length: 6 }, (_, index) => (
              <div key={index} className="aspect-[4/3] animate-pulse rounded-2xl bg-[color:var(--customer-gold-light)]" />
            ))}
          </div>
        ) : loadFailed ? (
          <CustomerEmpty icon={Camera} title="Gallery unavailable" description="Refresh the page to try again." />
        ) : visibleItems.length === 0 ? (
          <CustomerEmpty
            icon={filter === 'VIDEO' ? Film : ImageIcon}
            title={items.length === 0 ? 'Gallery coming soon' : filter === 'VIDEO' ? 'No videos yet' : 'No photos yet'}
            description={items.length === 0 ? 'Published event photos and videos will appear here.' : 'Try another filter to see available media.'}
          />
        ) : (
          <section className="customer-gallery-grid" aria-label="Event photos and videos">
            {visibleItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setSelected(item)}
                aria-haspopup="dialog"
                aria-label={`View ${item.type === 'VIDEO' ? 'video' : 'photo'}${item.title ? `: ${item.title}` : ''}`}
                className="group customer-gallery-tile"
              >
                {item.type === 'VIDEO' ? (
                  item.thumbnailUrl ? (
                    <img
                      src={toMediaUrl(item.thumbnailUrl)}
                      alt=""
                      loading="lazy"
                    />
                  ) : (
                    <video
                      src={toMediaUrl(item.url)}
                      muted
                      playsInline
                      preload="metadata"
                    />
                  )
                ) : (
                  <img
                    src={toMediaUrl(item.thumbnailUrl ?? item.url)}
                    alt={item.title ?? 'Event gallery photo'}
                    loading="lazy"
                  />
                )}
                {item.type === 'VIDEO' ? (
                  <span className="absolute left-1/2 top-1/2 grid h-12 w-12 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-white text-neutral-950 shadow-xl transition-transform group-hover:scale-110">
                    <PlayCircle size={25} />
                  </span>
                ) : null}
                <div className="customer-gallery-caption">
                  <span className="customer-gallery-type">
                    {item.type === 'VIDEO' ? <Film size={11} /> : <ImageIcon size={11} />}
                    {item.type === 'VIDEO' ? 'Video' : 'Photo'}
                  </span>
                  {item.title ? (
                    <p className="mt-2 truncate text-sm font-semibold text-white">{item.title}</p>
                  ) : null}
                </div>
              </button>
            ))}
          </section>
        )}
      </main>
      <CustomerFooter companyName={company?.name} />

      {selected ? (
        <GalleryViewer
          item={selected}
          hasMultiple={visibleItems.length > 1}
          onClose={() => setSelected(null)}
          onPrevious={() => setSelected((current) => adjacentItem(visibleItems, current, -1))}
          onNext={() => setSelected((current) => adjacentItem(visibleItems, current, 1))}
        />
      ) : null}
    </div>
  );
}

function GalleryViewer({
  item,
  hasMultiple,
  onClose,
  onPrevious,
  onNext,
}: {
  item: GalleryItem;
  hasMultiple: boolean;
  onClose: () => void;
  onPrevious: () => void;
  onNext: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/95 px-3 py-5 backdrop-blur-md md:px-16"
      role="dialog"
      aria-modal="true"
      aria-label={item.title ?? 'Gallery media viewer'}
      onClick={onClose}
    >
      <button
        type="button"
        aria-label="Close media viewer"
        onClick={onClose}
        className="absolute right-4 top-4 z-10 grid h-11 w-11 place-items-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
      >
        <X size={21} />
      </button>
      {hasMultiple ? (
        <>
          <button
            type="button"
            aria-label="Previous media"
            onClick={(event) => {
              event.stopPropagation();
              onPrevious();
            }}
            className="absolute left-3 top-1/2 z-10 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 md:left-6"
          >
            <ChevronLeft size={22} />
          </button>
          <button
            type="button"
            aria-label="Next media"
            onClick={(event) => {
              event.stopPropagation();
              onNext();
            }}
            className="absolute right-3 top-1/2 z-10 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 md:right-6"
          >
            <ChevronRight size={22} />
          </button>
        </>
      ) : null}
      <div
        className="flex max-h-full max-w-5xl flex-col items-center gap-3"
        onClick={(event) => event.stopPropagation()}
      >
        {item.type === 'VIDEO' ? (
          <video
            key={item.id}
            src={toMediaUrl(item.url)}
            poster={item.thumbnailUrl ? toMediaUrl(item.thumbnailUrl) : undefined}
            controls
            autoPlay
            playsInline
            className="max-h-[78vh] max-w-full rounded-2xl bg-black shadow-2xl"
          />
        ) : (
          <img
            src={toMediaUrl(item.url)}
            alt={item.title ?? 'Event gallery photo'}
            className="max-h-[78vh] max-w-full rounded-2xl object-contain shadow-2xl"
          />
        )}
        {item.title || item.description ? (
          <div className="max-w-xl text-center text-white">
            {item.title ? <p className="font-bold">{item.title}</p> : null}
            {item.description ? <p className="mt-1 text-sm text-white/65">{item.description}</p> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function adjacentItem(items: GalleryItem[], selected: GalleryItem | null, offset: number) {
  if (!selected || items.length === 0) return selected;
  const currentIndex = items.findIndex((item) => item.id === selected.id);
  const nextIndex = currentIndex < 0 ? 0 : (currentIndex + offset + items.length) % items.length;
  return items[nextIndex];
}
