import { ProductsCatalogView } from '../features/products/ProductsCatalogView';
import { ToastVariant } from '../components/ui';

export interface ProductsPageProps {
  onShowToast: (title: string, description: string, variant?: ToastVariant) => void;
}

export function ProductsPage({ onShowToast }: ProductsPageProps) {
  return <ProductsCatalogView onShowToast={onShowToast} />;
}
