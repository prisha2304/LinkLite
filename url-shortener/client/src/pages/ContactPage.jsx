import { useState } from 'react';
import { api } from '../services/api';

export default function ContactPage() {
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    subject: '',
    message: ''
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSubmitting(true);

    try {
      await api.submitContact(formData);
      setSuccess('Your message has been sent successfully! Thank you for reaching out.');
      setFormData({ name: '', email: '', subject: '', message: '' });
    } catch (err) {
      setError(err.message || 'Failed to submit contact message.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <header className="hero-section">
        <h1 className="main-heading">Get in Touch</h1>
        <p className="sub-heading">
          Have a question or feedback about LinkLite? Send us a message below.
        </p>
      </header>

      <section className="card contact-card">
        <form onSubmit={handleSubmit} className="contact-form">
          <div className="form-group">
            <label htmlFor="contact-name">
              Full Name <span className="required-star">*</span>
            </label>
            <input
              type="text"
              id="contact-name"
              name="name"
              value={formData.name}
              onChange={handleChange}
              placeholder="e.g. Alex Johnson"
              maxLength={100}
              required
              autoComplete="name"
            />
          </div>

          <div className="form-group">
            <label htmlFor="contact-email">
              Email Address <span className="required-star">*</span>
            </label>
            <input
              type="email"
              id="contact-email"
              name="email"
              value={formData.email}
              onChange={handleChange}
              placeholder="e.g. alex@example.com"
              maxLength={150}
              required
              autoComplete="email"
            />
          </div>

          <div className="form-group">
            <label htmlFor="contact-subject">
              Subject <span className="required-star">*</span>
            </label>
            <input
              type="text"
              id="contact-subject"
              name="subject"
              value={formData.subject}
              onChange={handleChange}
              placeholder="e.g. Feedback about LinkLite"
              maxLength={200}
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="contact-message">
              Message <span className="required-star">*</span>
            </label>
            <textarea
              id="contact-message"
              name="message"
              value={formData.message}
              onChange={handleChange}
              rows={5}
              placeholder="Write your message here (max 2000 characters)..."
              maxLength={2000}
              required
            />
          </div>

          {error && <div className="alert-box alert-error">{error}</div>}
          {success && <div className="alert-box alert-success">{success}</div>}

          <button
            type="submit"
            disabled={submitting}
            className="btn btn-primary btn-submit"
          >
            {submitting ? 'Sending Message...' : 'Send Message'}
          </button>
        </form>
      </section>
    </div>
  );
}
