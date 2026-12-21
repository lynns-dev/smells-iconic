// GET  (no productId): { [productId]: { reviews, average, count } } for every product.
// GET  ?productId=X:   { reviews, average, count } for that product.
// POST { productId, rating, text, author }: submits a review for moderation.
// Only approved reviews appear in public lists and aggregates.

import { getReviews, addReview } from '../../lib/reviewsStore';
import { buildReview } from '../../lib/buildReview';
import { PRODUCTS } from '../../lib/products';

function aggregate(reviews) {
  const approved = reviews.filter((r) => r.status === 'approved');
  const count = approved.length;
  const average = count === 0 ? 0 : Math.round((approved.reduce((s, r) => s + r.rating, 0) / count) * 10) / 10;
  return { count, average, reviews: approved };
}

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const { productId } = req.query;

      if (productId) {
        const reviews = await getReviews(productId);
        return res.status(200).json(aggregate(reviews));
      }

      const entries = await Promise.all(
        PRODUCTS.map(async (p) => {
          const reviews = await getReviews(p.id);
          return [p.id, aggregate(reviews)];
        })
      );
      return res.status(200).json(Object.fromEntries(entries));
    }

    if (req.method === 'POST') {
      const { productId, review, error } = buildReview(req.body);
      if (error) return res.status(400).json({ error });

      const updated = await addReview(productId, review);
      return res.status(200).json({ review, ...aggregate(updated) });
    }

    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error('Reviews API error:', err);
    return res.status(500).json({ error: err.message });
  }
}
