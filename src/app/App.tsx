import { RouterProvider } from 'react-router';
import { ProjectsProvider } from './providers/ProjectsProvider';
import { ToastProvider } from './providers/ToastProvider';
import { router } from './router';

export function App() {
  return (
    <ToastProvider>
      <ProjectsProvider>
        <RouterProvider router={router} />
      </ProjectsProvider>
    </ToastProvider>
  );
}
