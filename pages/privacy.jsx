import React from 'react';
import { adsPreference, adsPermissionMode, syncAdsPreference } from '../lib/adsPreference';
import { browserAdsOptedOut, setBrowserAdsOptOut } from '../lib/fbPixel';
import PolicyLayout, { PolicySection } from '../components/PolicyLayout';

export default function PrivacyPolicy() {
  const [optedOut, setOptedOut] = React.useState(null);
  const [notice, setNotice] = React.useState('');
  React.useEffect(()=>{const update=()=>setOptedOut(browserAdsOptedOut());window.addEventListener('si-ads-preference-changed',update);void syncAdsPreference().then(update);return()=>window.removeEventListener('si-ads-preference-changed',update);},[]);
  function changeBrowserAds(off) {
    if (setBrowserAdsOptOut(off)) {
      setOptedOut(browserAdsOptedOut());
      setNotice(off ? 'Meta advertising measurement turned off.' : 'Your preference is saved. Browser privacy signals still apply; reload to enable where permitted.');
    } else setNotice('Your browser did not save the preference. Browser privacy settings can also block tracking.');
  }
  return (
    <PolicyLayout title="Privacy Policy" updated="January 1, 2027">
      <p>
        This policy explains what information Smells Iconic ("we," "us") collects when you visit smellsiconic.com or place an
        order, how we use it, and the choices you have. Your advertising privacy choices are described below.
      </p>

      <PolicySection title="Information we collect">
        <p>
          <strong>Information you give us</strong> — name, email, shipping and billing address, phone number, and
          payment details when you place an order, sign up for emails, or leave a review. Card numbers are entered
          directly into our payment processor's systems and never touch our servers.
        </p>
        <p style={{ marginTop: 12 }}>
          <strong>Information collected automatically</strong> — pages viewed, products added to cart, general
          location (city/country, from your IP address), device and browser type, and how you arrived at the site
          (e.g. an ad click). We use cookies and similar technologies to collect this.
        </p>
      </PolicySection>

      <PolicySection title="Optional birthday program">
        <p>If you choose to join our birthday program, we collect your email address and birthday month and day, without a birth year, together with your program consent and the time it was recorded. We associate these details with your email for this brand only. Birthday signup is separate from general email and SMS marketing subscriptions, and no purchase is required.</p>
        <p style={{ marginTop: 12 }}>We are collecting preferences while the program is being planned; gifts and benefits are not guaranteed, and this signup does not activate messages or payments. You can ask us to update or remove your birthday details and withdraw consent using the contact details below. We retain them while your birthday-program consent is active or until you ask us to remove them; a minimal withdrawal record may remain.</p>
      </PolicySection>

      <PolicySection title="How we use it">
        <p>We use your information to:</p>
        <ul style={list}>
          <li>Process orders, payments, and shipping, and to contact you about them</li>
          <li>Respond to customer service requests</li>
          <li>Send marketing emails, if you've opted in — you can unsubscribe at any time</li>
          <li>Measure and improve the site, and show you relevant ads (see "Analytics and advertising" below)</li>
          <li>Detect and prevent fraud</li>
        </ul>
      </PolicySection>

      <PolicySection title="Analytics and advertising">
        <p>We use the following third-party tools:</p>
        <ul style={list}>
          <li>
            <strong>Meta (Facebook/Instagram) Pixel and Conversions API</strong> — helps us measure ad performance
            and show relevant ads on Meta platforms. Meta receives events like page views, cart additions, and
            purchases. When you provide a valid checkout email, the browser Pixel may use its hashed value for matching, when permitted by your choice or applicable regional setting. Server conversion events may include hashed email, and for eligible completed orders hashed name, existing valid phone, city, state, postal code and country, plus existing opaque session ID, permitted Meta click/browser identifiers, IP and user agent. No new phone field, exact street address, payment or birthday information is sent. Hashed information remains personal information.
          </li>
        </ul>
        <p style={{ marginTop: 12 }}>
          You can limit this tracking using your browser's privacy settings, ad blockers, or Meta's own ad
          preferences at facebook.com/adpreferences.
        </p>
        <h3 id="privacy-choices">Privacy Choices / Do Not Sell or Share</h3>
        <p>Reviewed US regions, including nationwide if enabled, may use ordinary ad measurement unless you opt out. Unknown or non-US regions remain off unless you explicitly allow it. GPC and Do Not Track override both. Declining does not affect checkout. We do not use session replay. First-party campaign tags and operational analytics remain separate.</p>
        <p>Meta advertising preference: {optedOut === null ? 'Checking…' : adsPreference() === 'unknown' ? 'Not enabled (off)' : optedOut ? 'Off' : adsPermissionMode() === 'regional' ? 'On (regional setting)' : 'On (your choice)'}. Browser and direct server Meta measurement honor this choice and Global Privacy Control or Do Not Track. Declining does not affect order processing.</p>
        <button type="button" disabled={optedOut === null} onClick={() => changeBrowserAds(false)}>Allow Meta measurement</button>{' '}
        <button type="button" disabled={optedOut === null} onClick={() => changeBrowserAds(true)}>Turn off Meta measurement</button>
        <p role="status">{notice}</p>
      </PolicySection>

      <PolicySection title="Payment processing">
        <p>
          Payments are processed by QuickBooks Payments (Intuit) and PayPal, Inc. When you check out, your payment
          details are sent directly to whichever processor you choose, under their own privacy policies — we never
          see or store full card numbers.
        </p>
      </PolicySection>

      <PolicySection title="Sharing your information">
        <p>
          We do not sell personal information for money. Advertising measurement may constitute sharing for cross-context behavioral advertising under some laws; use the choices above to opt out. We also share information with service providers that help us run the
          store — payment processors, shipping carriers, email/marketing tools, and the analytics providers listed
          above — and only as needed for them to do that work, or when required by law.
        </p>
      </PolicySection>

      <PolicySection title="Data retention">
        <p>
          We keep order records as long as needed for accounting, tax, and legal purposes. Analytics data is
          generally retained for a limited window and then aggregated or deleted.
        </p>
      </PolicySection>

      <PolicySection title="Your rights">
        <p>
          Depending on where you live, you may have the right to access, correct, or delete the personal information
          we hold about you, or to opt out of marketing communications. To make a request, email us at{' '}
          <a href="mailto:hello@smellsiconic.com" style={{ textDecoration: 'underline' }}>hello@smellsiconic.com</a>.
        </p>
      </PolicySection>

      <PolicySection title="Children's privacy">
        <p>This site is not directed at children under 13, and we do not knowingly collect information from them.</p>
      </PolicySection>

      <PolicySection title="Changes to this policy">
        <p>
          We may update this policy from time to time. Changes take effect as soon as they're posted here, with the
          "last updated" date above reflecting the most recent revision.
        </p>
      </PolicySection>

      <PolicySection title="Contact">
        <p>
          Questions about this policy? Email{' '}
          <a href="mailto:hello@smellsiconic.com" style={{ textDecoration: 'underline' }}>hello@smellsiconic.com</a>.
        </p>
      </PolicySection>
    </PolicyLayout>
  );
}

const list = { paddingLeft: 22, marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 };
