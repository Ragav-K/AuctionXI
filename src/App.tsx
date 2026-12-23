import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuctionSocket } from './hooks/useAuctionSocket';
import { Home, Rules } from './components/Home';
import { PublicPlayers } from './components/PlayerPool';
import { CreateAuction } from './components/CreateAuction';
import { JoinAuction } from './components/JoinAuction';
import { ContinueAuction } from './components/ContinueAuction';
import { AuctionRoom } from './components/AuctionRoom';
import { warmupServer } from './services/api';
import { useAuctionStore } from './store/auctionStore';

function Pages() {
  const user = useAuctionStore((state) => state.user);
  const location = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);
  if (user)
    return (
      <Routes>
        <Route path="/auction/:tab" element={<AuctionRoom />} />
        <Route path="/auctioneer/setup" element={<Navigate to="/auction/players" replace />} />
        <Route path="*" element={<Navigate to="/auction/live" replace />} />
      </Routes>
    );
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/create" element={<CreateAuction />} />
      <Route path="/join" element={<JoinAuction />} />
      <Route path="/continue" element={<ContinueAuction />} />
      <Route path="/players" element={<PublicPlayers />} />
      <Route path="/rules" element={<Rules />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  useAuctionSocket();
  useEffect(() => {
    warmupServer();
    const id = window.setInterval(warmupServer, 300000);
    return () => window.clearInterval(id);
  }, []);
  return (
    <BrowserRouter>
      <Pages />
    </BrowserRouter>
  );
}
