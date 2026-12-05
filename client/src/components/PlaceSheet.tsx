import { useEffect, useState } from 'react';
import { api, photoUrl, type Community, type PlaceDetails, type Review, type Route } from '../lib/api.ts';
import { useSettings, setSettings } from '../lib/settings.ts';
import { date } from '../lib/format.ts';
import { Rating, StarInput } from './Rating.tsx';

const PRICE: Record<string, string> = {
  PRICE_LEVEL_FREE: 'Free', PRICE_LEVEL_INEXPENSIVE: '$', PRICE_LEVEL_MODERATE: '$$',
  PRICE_LEVEL_EXPENSIVE: '$$$', PRICE_LEVEL_VERY_EXPENSIVE: '$$$$',
};

export function PlaceSheet({ placeId, route, onClose }: { placeId: string; route?: Route; onClose: () => void }) {
  const [place, setPlace] = useState<(PlaceDetails & { community: Community }) | null>(null);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'about' | 'reviews'>('about');

  const loadReviews = () => api.reviews(placeId).then(setReviews, () => {});
  useEffect(() => {
    setPlace(null);
    setError('');
    api.place(placeId).then(setPlace, (e) => setError(e.message));
    loadReviews();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placeId]);

  const ll = place ? `${place.location.lat},${place.location.lng}` : '';
  const community = reviews.length
    ? { rating: reviews.reduce((s, r) => s + r.rating, 0) / reviews.length, count: reviews.length }
    : null;

  return (
    <div className="modal sheet-modal" onClick={onClose}>
      <div className="modal-card place-sheet" onClick={(e) => e.stopPropagation()}>
        <button className="close" onClick={onClose} aria-label="Close">✕</button>
        {error && <p className="banner warn">{error}</p>}
        {!place && !error && <p className="muted center">Loading…</p>}
        {place && (
          <>
            {place.photos.length > 0 && (
              <div className="photos">
                {place.photos.map((ph) => (
                  <figure key={ph.name}>
                    <img src={photoUrl(ph.name, 640)} alt="" loading="lazy" />
                    {ph.attributions[0] && (
                      <figcaption><a href={ph.attributions[0].uri} target="_blank" rel="noopener">{ph.attributions[0].name}</a></figcaption>
                    )}
                  </figure>
                ))}
              </div>
            )}
            <h2>{place.name}</h2>
            <p className="muted small">
              {[place.type, place.priceLevel && PRICE[place.priceLevel]].filter(Boolean).join(' · ')}
              {place.businessStatus && place.businessStatus !== 'OPERATIONAL' && (
                <b className="closed"> · {place.businessStatus === 'CLOSED_PERMANENTLY' ? 'Permanently closed' : 'Temporarily closed'}</b>
              )}
              {place.openNow != null && <span className={place.openNow ? 'open' : 'closed'}> · {place.openNow ? 'Open now' : 'Closed now'}</span>}
            </p>
            <div className="ratings">
              {place.rating != null && (
                <div><Rating value={place.rating} /> <b>{place.rating.toFixed(1)}</b> <span className="muted small">{place.ratingCount} Google reviews</span></div>
              )}
              <div>
                {community ? <><Rating value={community.rating} /> <b>{community.rating.toFixed(1)}</b> <span className="muted small">{community.count} My Way review{community.count > 1 ? 's' : ''}</span></>
                  : <span className="muted small">No My Way reviews yet</span>}
              </div>
            </div>

            <div className="row wrap">
              <a className="btn small" href={`https://www.google.com/maps/dir/?api=1&destination=${ll}&destination_place_id=${place.id}`} target="_blank" rel="noopener">Directions</a>
              {place.phone && <a className="btn small" href={`tel:${place.internationalPhone ?? place.phone}`}>📞 Call</a>}
              {place.website && <a className="btn small" href={place.website} target="_blank" rel="noopener">🌐 Website</a>}
              {place.googleMapsUri && <a className="btn small" href={place.googleMapsUri} target="_blank" rel="noopener">Google Maps</a>}
              <a className="btn small" href={`https://maps.apple.com/place?coordinate=${ll}&name=${encodeURIComponent(place.name)}`} target="_blank" rel="noopener">Apple Maps</a>
            </div>

            <div className="seg tabs-inline">
              <button className={tab === 'about' ? 'on' : ''} onClick={() => setTab('about')}>About</button>
              <button className={tab === 'reviews' ? 'on' : ''} onClick={() => setTab('reviews')}>Reviews ({reviews.length + place.googleReviews.length})</button>
            </div>

            {tab === 'about' ? (
              <div className="about">
                {place.summary && <p>{place.summary}</p>}
                <p>📍 {place.address}</p>
                {place.phone && <p>📞 <a href={`tel:${place.internationalPhone ?? place.phone}`}>{place.phone}</a></p>}
                {place.website && <p>🌐 <a href={place.website} target="_blank" rel="noopener">{new URL(place.website).hostname.replace(/^www\./, '')}</a></p>}
                {place.hours && (
                  <details>
                    <summary>🕑 Opening hours</summary>
                    <ul className="hours">{place.hours.map((h) => <li key={h}>{h}</li>)}</ul>
                  </details>
                )}
                {place.features.length > 0 && <div className="chips">{place.features.map((f) => <span key={f} className="chip static">{f}</span>)}</div>}
              </div>
            ) : (
              <div className="reviews">
                <ReviewForm placeId={placeId} route={route} existing={reviews.find((r) => r.mine)} onSaved={loadReviews} />
                {reviews.length > 0 && <h3>From My Way travellers</h3>}
                {reviews.map((r) => (
                  <article key={r.id} className="review">
                    <header><b>{r.author}</b> <Rating value={r.rating} /> <span className="muted small">{date(r.createdAt)}</span></header>
                    {r.text && <p>{r.text}</p>}
                    {r.route && <p className="muted small">Visited on <a href={`/r/${r.route.shareId}`}>{r.route.name}</a></p>}
                    {r.mine && <button className="link danger small" onClick={async () => { await api.deleteReview(r.id); loadReviews(); }}>Delete my review</button>}
                  </article>
                ))}
                {place.googleReviews.length > 0 && <h3>From Google</h3>}
                {place.googleReviews.map((r, i) => (
                  <article key={i} className="review">
                    <header>
                      {r.authorPhoto && <img className="avatar" src={r.authorPhoto} alt="" referrerPolicy="no-referrer" />}
                      {r.authorUri ? <a href={r.authorUri} target="_blank" rel="noopener"><b>{r.author}</b></a> : <b>{r.author}</b>}{' '}
                      <Rating value={r.rating} /> <span className="muted small">{r.when}</span>
                    </header>
                    {r.text && <p>{r.text}</p>}
                  </article>
                ))}
              </div>
            )}
            <p className="attribution">Business details and Google reviews © Google</p>
          </>
        )}
      </div>
    </div>
  );
}

function ReviewForm({ placeId, route, existing, onSaved }: { placeId: string; route?: Route; existing?: Review; onSaved: () => void }) {
  const settings = useSettings();
  const [rating, setRating] = useState(existing?.rating ?? 0);
  const [text, setText] = useState(existing?.text ?? '');
  const [author, setAuthor] = useState(settings.displayName);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => { if (existing) { setRating(existing.rating); setText(existing.text); } }, [existing?.id]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rating) return setMsg('Pick a star rating');
    setBusy(true);
    try {
      if (author !== settings.displayName) setSettings({ displayName: author });
      await api.postReview(placeId, { rating, text, author, routeId: route?.id });
      setMsg(existing ? 'Review updated' : 'Thanks for your review!');
      onSaved();
    } catch (err) { setMsg((err as Error).message); }
    setBusy(false);
  };

  return (
    <form className="review-form" onSubmit={submit}>
      <h3>{existing ? 'Your review' : 'Rate this place'}</h3>
      <StarInput value={rating} onChange={setRating} />
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={4000} placeholder="What should other travellers on this route know?" />
      <div className="row">
        <input value={author} onChange={(e) => setAuthor(e.target.value)} maxLength={60} placeholder="Your name" />
        <button className="btn primary" disabled={busy}>{existing ? 'Update' : 'Post'}</button>
      </div>
      {msg && <p className="muted small">{msg}</p>}
    </form>
  );
}
