import { Link } from 'react-router-dom';

/**
 * Minimal structural 404 page for routing proof.
 */
export function NotFoundPage() {
  return (
    <div className="text-center py-16">
      <h1 className="text-4xl font-extrabold text-gray-900 mb-2">404</h1>
      <p className="text-gray-600 mb-6">الصفحة المطلوبة غير موجودة.</p>
      <Link
        to="/"
        className="inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md text-white bg-blue-600 hover:bg-blue-700"
      >
        العودة إلى الصفحة الرئيسية
      </Link>
    </div>
  );
}
