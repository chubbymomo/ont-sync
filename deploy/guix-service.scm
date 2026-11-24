;; Draft for the system config — modelled on how `lexicon` runs (a shepherd
;; service around `docker-compose up` with an env file under /docker).
;; Adapt names/modules to your config; I could not read it.

;; 1. Shepherd service
(define ont-sync-checkout
  ;; Or (local-file "/home/claude/Projects/ont-sync" #:recursive? #t),
  ;; or a git-checkout of the repo once it is on GitHub.
  (local-file "/home/claude/Projects/ont-sync" "ont-sync-checkout"
              #:recursive? #t
              #:select? (lambda (file stat)
                          (not (or (string-contains file "/node_modules")
                                   (string-contains file "/dist")
                                   (string-contains file "/.git")
                                   (string-contains file "/data"))))))

(define ont-sync-service
  (simple-service 'ont-sync shepherd-root-service-type
    (list (shepherd-service
           (provision '(ont-sync))
           (requirement '(user-processes dockerd))
           (documentation "OpenNutriTracker sync + MCP server.")
           (start #~(make-forkexec-constructor
                     (list #$(file-append docker-compose "/bin/docker-compose")
                           "--project-name" "ont-sync"
                           "--project-directory" #$ont-sync-checkout
                           "--file" #$(file-append ont-sync-checkout "/docker-compose.yml")
                           "up" "--build" "--remove-orphans")
                     #:log-file "/var/log/ont-sync.log"))
           (stop #~(make-kill-destructor))
           (respawn? #t)))))

;; 2. Certificate (next to the other certbot certificate-configurations)
(certificate-configuration
  (domains '("nutrition.thewilley.family"))
  (deploy-hook %nginx-deploy-hook))

;; 3. nginx: add deploy/nginx-nutrition.conf as a server block, the same
;;    way the lexicon.thewilley.family block is added.
