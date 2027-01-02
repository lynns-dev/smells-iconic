import CollectionPurchase from '../components/CollectionPurchase';
import React from 'react';
import Link from 'next/link';
import Header from '../components/Header';
import CartDrawer from '../components/CartDrawer';
import ProductVisual from '../components/ProductVisual';
import Marquee from '../components/Marquee';
import Footer from '../components/Footer';
import { ArchivedX, BringBackButton } from '../components/Archived';
import { PRODUCTS, archivedLast, getProductById, BABYGIRL_PERFUME_ID, BABYGIRL_PRICE_TEST } from '../lib/products';
import { useCart } from '../lib/useCart';
import { useAllReviews } from '../lib/useReviews';
import { T, S } from '../lib/theme';
import { exposeExperiment } from '../lib/experiments';


export default function HomePage() {
  const c = useCart();
  // Newsletter signup → the store's contact list (admin → Subscribers).
  const [newsEmail, setNewsEmail] = React.useState('');
  const [newsBusy, setNewsBusy] = React.useState(false);
  const [newsDone, setNewsDone] = React.useState(false);
  const handleNewsletter = async (e) => {
    e.preventDefault();
    if (!newsEmail.trim()) return;
    setNewsBusy(true);
    try {
      await fetch('/api/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: newsEmail, consent: true, source: 'newsletter' }),
      });
    } catch {
      // still thank them; nothing they can do differently
    }
    setNewsBusy(false);
    setNewsDone(true);
  };

  const collectionRef = React.useRef(null);
  const perfumeCardRef = React.useRef(null);
  const featured = archivedLast(PRODUCTS.filter(p => p.id !== 'the-archive-trio' && (p.id !== BABYGIRL_PERFUME_ID || c.perfumeVariant)).map(c.resolveProduct));
  React.useEffect(() => {
    if (!c.perfumeVariant || !perfumeCardRef.current) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { exposeExperiment(BABYGIRL_PRICE_TEST); observer.disconnect(); }
    }, {threshold:0.4});
    observer.observe(perfumeCardRef.current);
    return () => observer.disconnect();
  }, [c.perfumeVariant]);
  const scrollCollection = direction => {
    const row = collectionRef.current;
    if (row) row.scrollBy({left:direction * row.clientWidth * 0.8,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
  };
  // Permanent homepage hero: Babygirl campaign creative.
  const babygirl = getProductById('babygirl');
  const reviewsByProduct = useAllReviews();
  const siteReviews = React.useMemo(() => {
    const all = Object.values(reviewsByProduct).flatMap((r) => r.reviews || []);
    const count = all.length;
    const average = count === 0 ? 0 : Math.round((all.reduce((s, r) => s + r.rating, 0) / count) * 10) / 10;
    const recommendPct = count === 0 ? 0 : Math.round((all.filter((r) => r.rating >= 4).length / count) * 100);
    return { all, count, average, recommendPct };
  }, [reviewsByProduct]);
  return (
    <div className="airy-home">
      <Header cartCount={c.count} onCartClick={() => c.setOpen(true)} />
      {/* HERO — permanent Babygirl campaign creative */}
      <section style={heroWrap}>
        {babygirl && (
          <div className="hero-grid" style={heroBg}>
            <div className="hero-text" style={heroContent}>
              <div>
                <span className="hero-label" style={{ ...S.label, display: 'block', marginBottom: 26, color: T.ink }}>The fragrance archive / 01</span>
                <h1 style={heroH1}>Meet<br />Babygirl.</h1>
                <p style={heroSub}>Marshmallow fluff. Warm milk. Soft vanilla. Sweet on purpose.</p>
                {siteReviews.count > 0 && (
                  <div style={hrate}>
                    <span style={{ letterSpacing: '2px', color: T.ink }}>{'★'.repeat(Math.round(siteReviews.average))}{'☆'.repeat(5 - Math.round(siteReviews.average))}</span>
                    {' '}{siteReviews.average.toFixed(1)} · {siteReviews.count} review{siteReviews.count === 1 ? '' : 's'}
                  </div>
                )}
                <div style={{ display: 'flex', gap: 20, alignItems: 'center', flexWrap: 'wrap' }}>
                  <Link href={`/product/${babygirl.id}`} style={heroBtn}>Shop Babygirl — ${babygirl.price} <span aria-hidden="true">↗</span></Link>
                  <a href="#notes" style={heroLink}>The scents</a>
                </div>
              </div>
            </div>
            <div className="hero-img hero-campaign" role="img" aria-label="Woman in golden sunlight holding Smells Iconic Babygirl body mist" />
          </div>
        )}
      </section>

      <section id="shop" style={band}>
        <div style={{ ...S.wrap, textAlign: 'left' }}>
          <p style={S.label}>The archive</p>
          <h2 style={{ ...S.h2, marginTop: 12 }}>The collection.</h2>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:16,marginTop:24}}>
            <p style={{fontSize:13,color:T.soft,margin:0}}>Explore the full collection · swipe or scroll</p>
            <div style={{display:'flex',gap:8}}>
              <button type="button" aria-label="Previous products" onClick={()=>scrollCollection(-1)} style={{...S.btnOutline,padding:'10px 16px',minHeight:44}}>←</button>
              <button type="button" aria-label="Next products" onClick={()=>scrollCollection(1)} style={{...S.btnOutline,padding:'10px 16px',minHeight:44}}>→</button>
            </div>
          </div>
          <div ref={collectionRef} className="col-grid" role="region" aria-label="Full product collection" tabIndex={0} style={colGrid}>
            {featured.map((p) => (
              <div key={p.id} ref={p.id === BABYGIRL_PERFUME_ID ? perfumeCardRef : null} className="col-item" style={pcard}>
                <Link href={`/product/${p.id}`} style={pimg}>
                  {p.badge && !p.archived && <span style={badge}>{p.badge}</span>}
                  <ProductVisual id={p.id} images={p.images} alt={p.name} width={104} />
                  {p.archived && <ArchivedX />}
                </Link>
                <div style={pcardText}>
                  <Link href={`/product/${p.id}`} style={{ fontFamily: T.display, fontWeight: 600, fontSize: 17, lineHeight: 1.35, display: 'block' }}>{p.name}</Link>
                  <div style={pnotes}>{p.tagline}</div>
                  <CollectionPurchase product={p} onAdd={() => c.add(p)} />
                </div>
              </div>
            ))}
          </div>
          <div style={{ marginTop: 40 }}><Link href="/shop" style={S.link}>View all</Link></div>
        </div>
      </section>

      {/* SPOTLIGHT — BABYGIRL */}
      {babygirl && (
        <section style={{ ...band, borderTop: `1px solid ${T.line}` }}>
          <div className="new-scent-grid" style={newScentGrid}>
            <div style={newScentImg}>
              <ProductVisual id={babygirl.id} images={babygirl.images} alt={babygirl.name} width={320} />
            </div>
            <div>
              <p style={S.label}>No. 01 — the reference</p>
              <h2 style={{ ...S.h2, marginTop: 12, textAlign: 'left' }}>Babygirl <span style={S.it}>is the moment.</span></h2>
              <p style={{ color: T.soft, fontSize: 15, margin: '18px 0 26px', maxWidth: '42ch' }}>{babygirl.description}</p>
              <Link href={`/product/${babygirl.id}`} style={S.btnFill}>Shop Babygirl</Link>
            </div>
          </div>
        </section>
      )}

      {/* REVIEWS */}
      <section id="reviews" style={{ ...band, background: T.paper, borderTop: `1px solid ${T.line}`, borderBottom: `1px solid ${T.line}` }}>
        <div style={{ ...S.wrap, textAlign: 'center' }}>
          <p style={S.label}>The verdict</p>
          <h2 style={{ ...S.h2, marginTop: 12 }}>Worn once, <span style={S.it}>worn forever.</span></h2>
          {siteReviews.count === 0 ? (
            <p style={{ color: T.soft, fontSize: 14, marginTop: 42 }}>No reviews yet — be the first to share yours on any product page.</p>
          ) : (
            <>
              <div style={{ marginTop: 42 }}>
                <div style={{ fontFamily: T.display, fontWeight: 400, fontSize: 56, lineHeight: 1 }}>{siteReviews.average.toFixed(1)}</div>
                <div style={{ color: T.ink, letterSpacing: '3px', fontSize: 14, margin: '6px 0 4px' }}>{'★'.repeat(Math.round(siteReviews.average))}{'☆'.repeat(5 - Math.round(siteReviews.average))}</div>
                <div style={{ fontSize: 11, letterSpacing: '0.16em', textTransform: 'uppercase', color: T.soft }}>{siteReviews.count} review{siteReviews.count === 1 ? '' : 's'} · {siteReviews.recommendPct}% recommend</div>
              </div>
              <div className="rev-grid" style={revGrid}>
                {siteReviews.all.slice().reverse().slice(0, 3).map((r) => (
                  <div key={r.id} className="rev-item" style={rev}>
                    <div style={{ color: T.ink, letterSpacing: '1.5px', fontSize: 12, marginBottom: 14 }}>{'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)}</div>
                    <p style={{ fontFamily: T.display, fontWeight: 400, fontSize: 17, lineHeight: 1.4, marginBottom: 16 }}>“{r.text}”</p>
                    <cite style={{ fontStyle: 'normal', fontSize: 10, letterSpacing: '0.16em', textTransform: 'uppercase', color: T.soft }}>{r.author}</cite>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </section>

      {/* THE FORMULA */}
      <section id="notes" style={{ ...band, background: T.panel, color: T.ink, textAlign: 'center' }}>
        <div style={S.wrap}>
          <p style={{ ...S.label, color: T.soft }}>The formula</p>
          <h2 style={{ ...S.h2, color: T.ink, marginTop: 12 }}>Every mood, <span style={S.it}>one archive.</span></h2>
          <div className="notes-grid" style={ncols}>
            {archivedLast(PRODUCTS.filter((p) => p.category !== 'set')).map((p) => (
              <div key={p.id} className="notes-item" style={ncol}>
                <div style={{ fontSize: 10, letterSpacing: '0.28em', textTransform: 'uppercase', color: T.soft, marginBottom: 14 }}>{p.name}</div>
                <div style={{ fontFamily: T.display, fontWeight: 400, fontSize: 18, lineHeight: 1.5, textTransform: 'capitalize' }}>{p.tagline}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* RITUAL */}
      <section style={band}>
        <div style={{ ...S.wrap, textAlign: 'center' }}>
          <p style={S.label}>The ritual</p>
          <h2 style={{ ...S.h2, marginTop: 12 }}>Three soft motions.</h2>
          <div className="rit-grid" style={ritGrid}>
            {[['i', 'Fresh out the shower', 'Mist onto clean, warm skin — that’s when it holds longest.'],
              ['ii', 'Where you’d get kissed', 'Collarbones, neck, wrists, the backs of the knees.'],
              ['iii', 'Reapply whenever', 'It’s a mist, not a perfume — spray as often as the moment calls for it.']].map(([n, h, p], i) => (
              <div key={i}>
                <div style={{ fontFamily: T.display, fontWeight: 400, fontSize: 24 }}>{n}</div>
                <h4 style={{ fontFamily: T.display, fontWeight: 400, fontSize: 19, margin: '12px 0 6px' }}>{h}</h4>
                <p style={{ fontSize: 13, color: T.soft, maxWidth: '30ch', margin: '0 auto' }}>{p}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* NEWSLETTER */}
      <section style={{ ...band, textAlign: 'center', borderTop: `1px solid ${T.line}` }}>
        <p style={S.label}>The list</p>
        <h2 style={{ ...S.h2, marginTop: 12 }}>Get access <span style={S.it}>before it drops.</span></h2>
        <p style={{ color: T.soft, fontSize: 15, margin: '16px auto 28px', maxWidth: '40ch' }}>Get first access to new drops before they sell out.</p>
        {newsDone ? (
          <p style={{ fontSize: 15, color: T.ink }}>You’re on the list. Thanks for signing up.</p>
        ) : (
          <form style={newsForm} onSubmit={handleNewsletter}>
            <input type="email" required placeholder="Email address" aria-label="email" style={newsInput} value={newsEmail} onChange={(e) => setNewsEmail(e.target.value)} />
            <button type="submit" disabled={newsBusy} style={{ background: 'none', border: 'none', fontSize: 11, fontWeight: 700, letterSpacing: '0.2em', textTransform: 'uppercase', cursor: 'pointer', fontFamily: T.sans, opacity: newsBusy ? 0.5 : 1 }}>Subscribe</button>
          </form>
        )}
        <p style={{fontSize:11,color:T.soft,marginTop:12}}>Newsletter signup is separate from advertising measurement. <Link href="/privacy#privacy-choices">Privacy Choices</Link></p>
      </section>

      <Marquee />
      <Footer />

      <CartDrawer {...c} onClose={() => c.setOpen(false)} />

      <style jsx>{`
         .hero-grid { height: clamp(560px, 64vw, 760px); min-height: 560px; }
        .hero-img { position:absolute; inset:0; z-index:0; }
        .hero-text { position:relative; z-index:1; max-width: 650px; }
        .hero-campaign { background: url(/images/si-babygirl-hero-sun.webp) 50% 40% / cover no-repeat; }
        .hero-text { padding: 0 clamp(24px,4.6vw,68px) 70px; }
        .hero-label {position:absolute;top:40px;left:clamp(24px,4.6vw,68px);}
        .hm-grid { grid-template-columns: 1fr 1fr; }
        .hm-cell + .hm-cell { border-left: 1px solid ${T.line}; }
        .col-grid { display:flex; overflow-x:auto; scroll-snap-type:x proximity; padding-bottom:16px; }
        .col-item { flex:0 0 calc((100% - 80px)/3); min-width:240px; scroll-snap-align:start; }
        .new-scent-grid { grid-template-columns: 1fr 1fr; }
        .rev-grid { grid-template-columns: repeat(3, 1fr); }
        .rev-item:nth-child(n + 2) { border-left: 1px solid ${T.line}; }
        .notes-grid { grid-template-columns: repeat(4, 1fr); }
        .notes-item:nth-child(n + 2) { border-left: 1px solid ${T.line}; }
        .rit-grid { grid-template-columns: repeat(3, 1fr); }

        @media (max-width: 960px) {
          .hero-grid { height: clamp(530px,92vw,650px); min-height:0; }
          .hero-campaign { background-image: linear-gradient(90deg,rgba(248,247,240,.86),rgba(248,247,240,.14) 78%), url(/images/si-babygirl-hero-sun-mobile.webp); background-position:center; }
          .hero-text { padding: 36px 24px 44px; }
          .hero-label {top:28px;left:24px;}
          .col-item { flex-basis:calc((100% - 24px)/2); }
        }

        @media (max-width: 680px) {
          .hm-grid { grid-template-columns: 1fr; }
          .hm-cell + .hm-cell { border-left: none; border-top: 1px solid ${T.line}; }
          .col-item { flex-basis:78%; min-width:220px; }
          .new-scent-grid { grid-template-columns: 1fr; gap: 34px; }
          .rev-grid { grid-template-columns: 1fr; }
          .rev-item { border-left: none; }
          .rev-item:nth-child(n + 2) { border-left: none; border-top: 1px solid ${T.line}; }
          .notes-grid { grid-template-columns: 1fr; }
          .notes-item { border-left: none; }
          .notes-item:nth-child(n + 2) { border-left: none; border-top: 1px solid ${T.line}; }
          .rit-grid { grid-template-columns: 1fr; gap: 34px; }
        }
      `}</style>
    </div>
  );
}

const announce = { textAlign: 'center', fontSize: 10, letterSpacing: '0.28em', textTransform: 'uppercase', color: T.white, background: T.ink, padding: '14px 20px', borderBottom: `1px solid ${T.line}`, overflow: 'hidden' };
const heroWrap = { position: 'relative' };
// Split hero: copy on a white panel, two photos side by side next to it
// (stacked above it on small screens). Text is never laid over the photos.
const heroBg = { position: 'relative', display: 'grid', background: T.paper, borderBottom: `1px solid ${T.line}` };
const heroImgs = { display: 'grid', gridTemplateColumns: '1fr 1fr' };
const heroImg = { backgroundSize: 'cover', backgroundPosition: 'center 30%' };
const heroContent = { display: 'flex', alignItems: 'flex-end', color: T.ink };
const heroH1 = { fontFamily: T.display, fontWeight: 700, fontSize: 'clamp(50px,6.1vw,86px)', lineHeight: 1.05, marginBottom: 22, color: T.ink, maxWidth: '17ch' };
const heroSub = { fontSize: 16, color: T.ink, maxWidth: '38ch', marginBottom: 26 };
const hrate = { display: 'flex', alignItems: 'center', gap: 9, fontSize: 12, color: T.ink, marginBottom: 30 };
const heroBtn = {...S.btnFill,minWidth:280,justifyContent:'space-between',letterSpacing:'0',textTransform:'none',fontSize:15,minHeight:55};
const heroLink = S.link;
const band = { padding: 'clamp(64px,7vw,110px) 0' };
const vcell = { padding: '46px 44px' };
const vtag = { fontSize: 10, letterSpacing: '0.24em', textTransform: 'uppercase', color: T.soft, marginBottom: 18 };
const vbig = { fontFamily: T.display, fontWeight: 400, fontSize: 42, lineHeight: 1, marginBottom: 18 };
const vlist = { listStyle: 'none', fontSize: 14, color: T.soft };
const vli = { padding: '8px 0' };
const colGrid = { display: 'flex', margin: '20px auto 0', gap: 40 };
const newScentGrid = { ...S.wrap, display: 'grid', gap: 60, alignItems: 'center' };
const newScentImg = { aspectRatio: '4/5', borderRadius:20, overflow: 'hidden', border: `1px solid ${T.line}`, display: 'flex', alignItems: 'center', justifyContent: 'center', background: T.paper };
const pcard = { textAlign: 'left' };
const badge = { position: 'absolute', top: 14, left: 14, fontSize: 9, letterSpacing: '0.18em', textTransform: 'uppercase', color: T.soft, background: 'rgba(251,245,241,0.9)', padding: '4px 8px', zIndex: 1 };
const pimg = { position: 'relative', aspectRatio: '1/1', borderRadius:20, display: 'block', overflow: 'hidden', width: '100%' };
const pcardText = { padding: '18px 8px 24px' };
const pnotes = { fontSize: 13, color: T.soft, margin: '8px 0 6px', textTransform:'capitalize' };
const revGrid = { display: 'grid', border: `1px solid ${T.line}`, marginTop: 48, borderRadius:20, overflow:'hidden' };
const rev = { padding: '34px 30px', textAlign: 'left' };
const ncols = { display: 'grid', margin: '48px auto 0', border: `1px solid ${T.line}` };
const ncol = { padding: '38px 14px' };
const ritGrid = { display: 'grid', gap: 44, marginTop: 54 };
const newsForm = { display: 'flex', maxWidth: 420, margin: '0 auto', border: `1px solid ${T.line}`, borderRadius:999, padding:'0 16px' };
const newsInput = { flex: 1, height: 48, border: 'none', background: 'transparent', color: T.ink, padding: '0 4px', fontSize: 14, fontFamily: T.sans, outline: 'none' };
