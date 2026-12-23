import { lazy, Suspense } from 'react';
import { useSession } from '../../lib/session.jsx';
import { modoSimplesAtivo } from '../../lib/modoSimplesAuto.js';

const Inicio = lazy(() => import('./Inicio.jsx'));
const InicioSimples = lazy(() => import('./InicioSimples.jsx'));

// Escolhe a tela inicial: escolha da nutri na ficha ou, sem escolha, idade acima de 50 anos.
export default function InicioRota() {
  const { profile } = useSession();
  return (
    <Suspense fallback={null}>
      {modoSimplesAtivo(profile) ? <InicioSimples /> : <Inicio />}
    </Suspense>
  );
}
