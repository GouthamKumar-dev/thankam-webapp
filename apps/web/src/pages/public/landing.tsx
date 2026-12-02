import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, ArrowUpRight, CalendarDays, Facebook, FileCheck2,
  Instagram, Mail, MapPin, MessageCircle, Phone, UtensilsCrossed,
} from 'lucide-react';
import { customerPortalService } from '@/features/customer-portal/customer-portal.service';
import './landing.css';

const logo = '/assets/img/Thankam_Logo.png';
const portalUrl = '/customer/portal';
const trackingUrl = '/customer/track';
const whatsappUrl = 'https://wa.me/919745684766?text=Hi%20Thankam%20Events%2C%20I%20would%20like%20to%20inquire%20about%20catering%20for%20my%20event.';
const facebookPage = import.meta.env.VITE_THANKAM_FACEBOOK_URL?.trim();

const socialProfiles = [
  {
    name: 'Instagram',
    detail: '@thankam.events',
    href: 'https://www.instagram.com/thankam.events/',
    icon: Instagram,
  },
  {
    name: 'Facebook',
    detail: facebookPage ? 'Thankam Events' : 'Find Thankam Events',
    href: facebookPage || 'https://www.facebook.com/search/pages/?q=Thankam%20Events%20Kollam',
    icon: Facebook,
  },
];

const portalSteps = [
  {
    title: 'Build your menu',
    description: 'Browse Kerala favourites and add the dishes you want to serve.',
    icon: UtensilsCrossed,
  },
  {
    title: 'Request a quote',
    description: 'Verify your mobile number and share your date, venue, and guest count.',
    icon: CalendarDays,
  },
  {
    title: 'Track and confirm',
    description: 'Review your quote and sign your catering agreement from the portal.',
    icon: FileCheck2,
  },
];

type WebsiteCompany = Awaited<ReturnType<typeof customerPortalService.websiteContent>>['company'];

export function PublicLandingPage() {
  const [company, setCompany] = useState<WebsiteCompany | null>(null);

  useEffect(() => {
    if (!window.location.hash) window.scrollTo(0, 0);
    let active = true;
    void customerPortalService.websiteContent()
      .then((content) => {
        if (active) setCompany(content.company);
      })
      .catch(() => null);

    return () => {
      active = false;
    };
  }, []);

  const companyName = company?.name || 'Thankam Events';
  const phone = company?.contact || company?.altContact || '+91 97456 84766';
  const phoneDigits = phone.replace(/\D/g, '');
  const callUrl = 'tel:+' + (phoneDigits.length === 10 ? '91' : '') + phoneDigits;
  const email = company?.email || 'info@thankamevents.in';

  return (
    <div id="homepage-top" className="thankam-home">
      <a className="thankam-skip-link" href="#homepage-content">Skip to content</a>
      <header className="thankam-header">
        <div className="thankam-container thankam-header-inner">
          <a href="#homepage-top" className="thankam-brand" aria-label={companyName + ' homepage'}>
            <img src={logo} alt="" width="42" height="42" />
            <span>{companyName}</span>
          </a>
          <nav className="thankam-nav" aria-label="Main navigation">
            <a href="#follow-us">Follow us</a>
            <a href="#how-it-works">How it works</a>
          </nav>
          <Link className="thankam-button thankam-button-header" to={portalUrl}>
            Customer portal <ArrowUpRight aria-hidden="true" size={15} />
          </Link>
        </div>
      </header>

      <main id="homepage-content" tabIndex={-1}>
        <section className="thankam-hero" aria-labelledby="homepage-title">
          <div className="thankam-container thankam-hero-layout">
            <div className="thankam-hero-copy">
              <p className="thankam-location"><MapPin size={15} aria-hidden="true" /> Kollam, Kerala</p>
              <h1 id="homepage-title">Kerala catering for your event</h1>
              <p className="thankam-hero-description">
                Plan your menu, request a quote, and manage your event with Thankam.
              </p>
              <div className="thankam-hero-actions">
                <Link to={portalUrl} className="thankam-button thankam-button-primary">
                  Open customer portal <ArrowRight size={17} aria-hidden="true" />
                </Link>
                <Link to={trackingUrl} className="thankam-text-link">
                  Track a quote <ArrowUpRight size={15} aria-hidden="true" />
                </Link>
              </div>
            </div>
            <div className="thankam-hero-image">
              <img
                src="/assets/img/Thankam_hero.png"
                alt="The illustrated Thankam catering team beside a sign listing weddings, engagements, catering, corporate events, inaugurations, and destination weddings"
                width="1672"
                height="941"
                fetchPriority="high"
              />
            </div>
          </div>
        </section>

        <section id="follow-us" className="thankam-social-section" aria-labelledby="homepage-social-title">
          <div className="thankam-container thankam-social-inner">
            <div className="thankam-social-heading">
              <h2 id="homepage-social-title">Follow Thankam Events</h2>
              <p>See our latest event photos, reels, and updates.</p>
            </div>
            <div className="thankam-social-profiles">
              {socialProfiles.map(({ name, detail, href, icon: Icon }) => (
                <a key={name} className="thankam-social-profile" href={href} target="_blank" rel="noopener noreferrer">
                  <span className="thankam-social-icon">
                    <Icon size={21} aria-hidden="true" />
                  </span>
                  <span className="thankam-social-text">
                    <strong>{name}</strong>
                    <small>{detail}</small>
                  </span>
                  <ArrowUpRight className="thankam-social-arrow" size={17} aria-hidden="true" />
                </a>
              ))}
            </div>
          </div>
        </section>

        <section id="how-it-works" className="thankam-portal-guide" aria-labelledby="homepage-portal-title">
          <div className="thankam-container thankam-guide-layout">
            <div className="thankam-guide-heading">
              <h2 id="homepage-portal-title">From menu to booking</h2>
              <p>Use the customer portal to plan the catering for your event and keep track of your request.</p>
              <Link to={portalUrl} className="thankam-button thankam-button-guide">
                Browse the menu <ArrowRight size={16} aria-hidden="true" />
              </Link>
            </div>
            <ol className="thankam-steps" role="list">
              {portalSteps.map(({ title, description, icon: Icon }) => (
                <li key={title} className="thankam-step">
                  <span className="thankam-step-icon"><Icon size={21} aria-hidden="true" /></span>
                  <div>
                    <h3>{title}</h3>
                    <p>{description}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>
      </main>

      <footer className="thankam-footer">
        <div className="thankam-container thankam-footer-inner">
          <div className="thankam-footer-brand">
            <img src={logo} alt="" width="44" height="44" />
            <div>
              <strong>{companyName}</strong>
              <p>Catering and events in Kollam, Kerala</p>
            </div>
          </div>
          <nav className="thankam-footer-contact" aria-label="Contact">
            <a href={callUrl}><Phone size={15} aria-hidden="true" /> {phone}</a>
            <a href={whatsappUrl} target="_blank" rel="noopener noreferrer"><MessageCircle size={15} aria-hidden="true" /> WhatsApp</a>
            <a href={'mailto:' + email}><Mail size={15} aria-hidden="true" /> {email}</a>
          </nav>
          <nav className="thankam-footer-portal" aria-label="Portal links">
            <Link to={portalUrl}>Customer portal <ArrowUpRight size={14} aria-hidden="true" /></Link>
            <Link to="/login">Staff sign-in <ArrowUpRight size={14} aria-hidden="true" /></Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

export default PublicLandingPage;
