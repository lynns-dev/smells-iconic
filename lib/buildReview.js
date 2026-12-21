import { PRODUCTS } from './products';

// Only server handlers choose whether a submission is an authorized import.
export function buildReview(body, { imported = false } = {}) {
  const { productId, rating, text, author } = body || {};
  if (!productId || !PRODUCTS.some((p) => p.id === productId)) {
    return { error: 'Unknown product.' };
  }
  const numericRating = Number(rating);
  if (!Number.isInteger(numericRating) || numericRating < 1 || numericRating > 5) {
    return { error: 'Rating must be a whole number from 1 to 5.' };
  }
  if (typeof text !== 'string' || !text.trim()) {
    return { error: 'Review text is required.' };
  }

  return { productId, review: {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    rating: numericRating,
    text: text.trim().slice(0, 2000),
    author: (typeof author === 'string' ? author.trim().slice(0, 80) : '') || 'Anonymous',
    createdAt: new Date().toISOString(),
    source: imported ? 'imported' : 'site',
    status: imported ? 'approved' : 'pending',
  } };
}
