import { openDB } from 'idb';
import type { Product } from '../types';
const db = openDB('labellens-research', 1, { upgrade(database) { database.createObjectStore('products', { keyPath: 'id' }); } });
export async function listProducts() { return (await db).getAll('products') as Promise<Product[]>; }
export async function saveProduct(product: Product) { await (await db).put('products', product); }
export async function deleteProduct(id: string) { await (await db).delete('products', id); }
export async function replaceProducts(products: Product[]) { const database = await db; const tx = database.transaction('products', 'readwrite'); await tx.store.clear(); for (const p of products) await tx.store.put(p); await tx.done; }
