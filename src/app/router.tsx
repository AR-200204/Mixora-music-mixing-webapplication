import { createBrowserRouter } from 'react-router';
import { LandingPage } from '@/pages/LandingPage';
import { DashboardHomePage } from '@/pages/DashboardHomePage';
import { ProjectsPage } from '@/pages/ProjectsPage';
import { ProjectWorkspacePage } from '@/pages/ProjectWorkspacePage';
import { SettingsPage } from '@/pages/SettingsPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { DashboardLayout } from '@/components/dashboard/DashboardLayout';
import { ScrollManager } from './ScrollManager';

export const router = createBrowserRouter([
  {
    element: <ScrollManager />,
    children: [
      { path: '/', element: <LandingPage /> },
      {
        path: '/dashboard',
        element: <DashboardLayout />,
        children: [
          { index: true, element: <DashboardHomePage /> },
          { path: 'projects', element: <ProjectsPage /> },
          { path: 'projects/:projectId', element: <ProjectWorkspacePage /> },
          { path: 'settings', element: <SettingsPage /> },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);
