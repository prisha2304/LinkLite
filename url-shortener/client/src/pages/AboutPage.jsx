export default function AboutPage() {
  return (
    <div>
      <header className="hero-section">
        <h1 className="main-heading">About LinkLite</h1>
        <p className="sub-heading">
          A modern full-stack URL shortener built to demonstrate React, Node.js, Express, and MongoDB.
        </p>
      </header>

      <section className="card">
        <h2 className="section-title">Project Overview</h2>
        <p className="content-paragraph">
          <strong>LinkLite</strong> is designed as a comprehensive full-stack web project demonstrating modern web architecture: RESTful API design, MongoDB aggregation and Mongoose data modeling, and a reactive single-page frontend with <strong>React</strong> and <strong>Vite</strong>.
        </p>
        <p className="content-paragraph">
          Whenever a user submits a long link, LinkLite generates a unique short code, stores it in MongoDB with custom alias, expiration, access limits, and password hashing, and delivers an instant HTTP redirect while capturing detailed analytics.
        </p>
      </section>

      <section className="card">
        <h2 className="section-title">Key Features</h2>
        <div className="feature-grid">
          <div className="feature-item">
            <div className="feature-icon">⚡</div>
            <h3>Fast URL Shortening</h3>
            <p>Transforms long URLs into clean, easy-to-share links with collision prevention and custom alias support.</p>
          </div>
          <div className="feature-item">
            <div className="feature-icon">📈</div>
            <h3>MongoDB Aggregated Analytics</h3>
            <p>Real-time analytics for clicks, referrers, devices, browsers, and 7-day trend visualizations.</p>
          </div>
          <div className="feature-item">
            <div className="feature-icon">🔒</div>
            <h3>Security &amp; Expiry Controls</h3>
            <p>PBKDF2-hashed passwords, expiry timestamps, click ceilings, and self-destructing one-time links.</p>
          </div>
          <div className="feature-item">
            <div className="feature-icon">⚛️</div>
            <h3>Modern React Architecture</h3>
            <p>Built with React Router, Context API, useReducer, custom hooks, and Chart.js.</p>
          </div>
        </div>
      </section>

      <section className="card">
        <h2 className="section-title">Technology Stack</h2>
        <ul className="tech-list">
          <li><strong>Frontend:</strong> React 19, Vite, React Router, Context API, Chart.js, and CSS3.</li>
          <li><strong>Backend:</strong> Node.js, Express.js REST API with proxy support.</li>
          <li><strong>Database:</strong> MongoDB Atlas with Mongoose schemas, compound indexes, virtuals, and aggregation pipelines.</li>
        </ul>
      </section>
    </div>
  );
}
