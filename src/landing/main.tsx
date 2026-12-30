import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import Landing from './pages/Landing';
import FestivalLanding from './pages/FestivalLanding';
import UploadHandoff from './pages/UploadHandoff';
import MerchHandoff from './pages/MerchHandoff';
import JoinHandoff from './pages/JoinHandoff';
import LegalLanding from './pages/LegalLanding';
import ShareLanding from './pages/ShareLanding';

import '../index.css';

// Entry of the public site (site.html, built by vite.site.config.ts). It has
// no app inside: only the landing, the festival landings, the legal pages
// /upload (the concert QR handoff to the app), /unirse (team invites
// and claim links) and /c/<id> (a concert shared from the app). Concert, venue
// and artist pages are static HTML from the prerender and never load this.
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/festival/:slug" element={<FestivalLanding />} />
        <Route path="/upload" element={<UploadHandoff />} />
        <Route path="/vuelta" element={<MerchHandoff />} />
        <Route path="/unirse" element={<JoinHandoff />} />
        <Route path="/c/:id" element={<ShareLanding />} />
        <Route path="/privacidad" element={<LegalLanding slug="privacidad" />} />
        <Route path="/condiciones" element={<LegalLanding slug="condiciones" />} />
        <Route path="/borrar-cuenta" element={<LegalLanding slug="borrar-cuenta" />} />
        <Route path="/licencia-momentos" element={<LegalLanding slug="licencia-momentos" />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  </React.StrictMode>,
);
