import { bucketOf, needFor } from "../../domain/stock.ts";
import { dimensionsOf } from "./format.ts";
import { StockBoard } from "./StockBoard.tsx";
import { useCommands, useStore } from "./store.ts";

export function Inventory() {
  const { vrste, plocice, materijali } = useStore((state) => state.catalogue);
  const production = useStore((state) => state.production);
  const klijenti = useStore((state) => state.clients.klijenti);
  const { ZaprimiZalihu } = useCommands();
  const buckets = Object.values(vrste)
    .filter((vrsta) => !vrsta.povucena)
    .map((vrsta) => ({
      vrsta,
      bucket: bucketOf(production, plocice, vrsta.vrstaId),
    }));
  return (
    <StockBoard
      materials={Object.values(materijali).map((materijal) => ({
        materialId: materijal.materijalId,
        name: materijal.naziv,
        unit: materijal.jedinica,
        onHand: materijal.naStanju,
        inUse: materijal.uUpotrebi,
        needs: buckets.flatMap(({ vrsta, bucket }) => {
          const quantity = needFor(materijal, bucket);
          return quantity > 0
            ? [{ bucketId: vrsta.vrstaId, name: vrsta.naziv, quantity }]
            : [];
        }),
      }))}
      buckets={buckets.map(({ vrsta, bucket }) => ({
        bucketId: vrsta.vrstaId,
        name: vrsta.naziv,
        size: dimensionsOf(vrsta),
        tileId:
          Object.values(plocice).find(
            (plocica) => plocica.vrstaId === vrsta.vrstaId,
          )?.plocicaId ?? "",
        onHand: bucket.naStanju,
        inProgress: bucket.uIzradi,
        shares: bucket.udjeli.map((udio) => ({
          orderId: udio.narudzbaId,
          customer: klijenti[udio.klijentId]?.ime ?? "",
          pieces: udio.komada,
          have: udio.naStanju,
          making: udio.uIzradi,
          missing: udio.nedostaje,
        })),
      }))}
      onReceive={(materijalId, kolicina) =>
        ZaprimiZalihu({ materijalId, kolicina })
      }
    />
  );
}
